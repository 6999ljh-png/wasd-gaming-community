import {announceStory} from './story-delivery.mjs';
import {mountFriendStories,signalStories} from './friend-stories.mjs';
import {mountNews} from './news.mjs';
import {mountCommunityCounts} from './community-metrics.mjs';
import {mountDiscovery} from './curation.mjs';
import {mountPolls,pollCopy,summary} from './polls.mjs';
import {shortenUnused} from './drafts.mjs';
import {mountRallies,rallyInsert,rallyCards} from './rallies.mjs';
import {pair,visibleTo} from './social.mjs';
import {mountComments} from './comments.mjs';
import {learnPost,mountInterests} from './feed-interest.mjs';
import { indexPost, pageOfPosts } from './post-search.mjs';
import { publishChecked } from './screen.mjs';
import { signal } from './live.mjs';
import { author, body, clean, clipPath, first, hash, id, isId, iso, mediaPaths, member, ownMedia, rate, requireThat, rows, run, stmt } from './db.mjs';

import { verifyHuman } from './challenge.mjs';
import { collectImages, deletePost, publishImages,retireReplaced } from './images.mjs';
const selection=`t.*,p.name,p.avatar,
  CASE WHEN t.mentioned IS NOT NULL THEN (SELECT m.name FROM players m
    JOIN friends f ON f.a=min(t.author,m.id) AND f.b=max(t.author,m.id) WHERE m.id=t.mentioned) END AS mention_name,
  EXISTS(SELECT 1 FROM rallies r WHERE r.post=t.id) AS planned,
  CASE WHEN t.poll<>'' THEN (SELECT count(*) FROM poll_votes WHERE post=t.id) END AS voters,
  (SELECT count(*) FROM comments WHERE post=t.id) AS comments,
  (SELECT count(*) FROM votes WHERE post=t.id AND vote=1) AS likes,
  (SELECT count(*) FROM votes WHERE post=t.id AND vote=-1) AS dislikes,
  (SELECT vote FROM votes WHERE post=t.id AND player=?) AS mine
  FROM posts t JOIN players p ON p.id=t.author `;

const articles='SELECT '+selection;
function post(row,uid) {
  return {id:row.id,author:author(row),userId:row.author,type:row.category,gameName:row.game,
    ...(row.poll&&{poll:summary(row)}),...(row.featured&&{featured:true}),
    ...(row.profile_pin&&{profilePinned:true}),...(row.pinned_until>Date.now()&&{pinnedUntil:row.pinned_until}),
    ...(row.mention_name&&(uid===row.author||uid===row.mentioned)&&{mention:{id:row.mentioned,name:row.mention_name}}),
    ...(row.planned&&{planned:true}),...(row.auto_title&&{autoTitle:true}),title:row.title,content:row.content,images:JSON.parse(row.images),tags:JSON.parse(row.tags),
    videoUrl:row.video,createdAt:iso(row.created),...(row.edited&&{editedAt:iso(row.edited)}),views:row.views,comments:row.comments,
    likes:row.likes,dislikes:row.dislikes,likedBy:row.mine===1?[uid]:[],dislikedBy:row.mine===-1?[uid]:[]};
}
const notify=`INSERT INTO notices(recipient,actor,target,kind,body,created)
  SELECT author,?,id,?,?,? FROM posts WHERE id=? AND author<>? `;
const emojis=['👍','😂','😭','🔥','💯','👏'];

function postCopy(input,category,game,images,video,planned,poll){
  const content=clean(input.content??'',category==='guide'?20000:5000,true);
  const title=clean(input.title??'',100,true);
  requireThat(['team','discussion','guide','highlight'].includes(category));
  requireThat(category!=='guide'||(title&&content));
  requireThat(content||images.length||video||planned||poll);
  if(video&&!clipPath(video)){
    const target=URL.canParse(video)?new URL(video):null;
    requireThat(target?.protocol==='https:'&&!target.username&&!target.password);
  }
  const fallback=poll?poll.question:planned?game+' · 找搭子':
    Array.from(content.split('\n')[0]).slice(0,45).join('')||[game,video?'视频分享':'图片分享'].filter(Boolean).join(' · ');
  return {title:title||fallback,auto:+!title,content};
}

export function mountForum(app) {
  app.use('/posts/:id/*',async(c,next)=>{
    const uid=c.get('user');
    if(uid) requireThat(await first(c.env.DB,'SELECT 1 FROM posts t WHERE id=? AND '+visibleTo('t.author'),
      c.req.param('id'),uid,uid),404);
    await next();
  });
  mountRallies(app);
  mountPolls(app);
  mountDiscovery(app);
  mountInterests(app);
  mountCommunityCounts(app);
  mountNews(app);
  mountFriendStories(app,articles,post);
  app.get('/posts',c=>pageOfPosts(c,selection,post));
  app.get('/forum/counts',async c=>{
    const uid=c.get('user')||'';
    const counts=await rows(c.env.DB,`SELECT game,count(*) AS n FROM posts WHERE ${visibleTo('author')} GROUP BY game`,uid,uid);
    return c.json({counts});
  });
  app.get('/posts/:id',async c=>{
    const uid=c.get('user')||'';
    const row=await first(c.env.DB,articles+'WHERE t.id=? AND '+visibleTo('t.author'),uid,c.req.param('id'),uid,uid);
    requireThat(row,404);
    const item=post(row,uid);
    if(uid&&row.planned)item.rally=(await rallyCards(c.env.DB,uid,[row.id])).get(row.id);
    return c.json({post:item});
  });
  app.post('/posts',async c=>{
    const db=c.env.DB,uid=member(c);
    const data=await body(c);
    const {ref,studioKey=null}=data;
    // A private composer payload must never fall through to public publishing.
    requireThat((data.scope===undefined||data.scope==='public')&&data.viewers===undefined);
    if(data.owner!==undefined)requireThat(data.owner===uid,403);
    requireThat(studioKey===null||isId(studioKey));
    requireThat(!ref||isId(ref.id)&&Number.isSafeInteger(ref.revision));
    const nonce=ref?.id||studioKey;
    // A retry of the exact same publish can use a new challenge token. A
    // changed draft from another device must stay in the editor instead.
    const digest=nonce?await hash(JSON.stringify([ref?.revision,data.title,data.content,data.type,data.gameName,
      data.images,data.tags,data.videoUrl,data.mention,data.rally,...(data.poll?[data.poll]:[])])):null;
    // Recover a response lost after the publish batch without duplicating a
    // post, media or notifications. The key is scoped to this author.
    if(nonce){
      const existing=await first(db,articles+'WHERE t.studio_key=? AND t.author=?',uid,nonce,uid);
      if(existing){
        requireThat(existing.studio_digest===digest,409);
        const item=post(existing,uid);
        if(item.planned)item.rally=(await rallyCards(db,uid,[item.id],true)).get(item.id);
        return c.json({post:item,recovered:true});
      }
    }
    if(ref)requireThat(await first(db,'SELECT 1 FROM post_drafts WHERE id=? AND player=? AND revision=? AND expires>?',
      ref.id,uid,ref.revision,Date.now()),409);
    const game=clean(data.gameName??'',80,true);
    const video=clean(data.videoUrl??'',2048,true),category=data.type||'discussion';
    requireThat(Array.isArray(data.tags??[]) && (data.tags??[]).length<=5);
    const tags=[...new Set((data.tags??[]).map(t=>clean(t,20)))],images=data.images??[];
    await ownMedia(db,uid,images,video);
    const poll=pollCopy(data.poll),paths=mediaPaths(images,video);
    const {title,content,auto}=postCopy(data,category,game,images,video,!!data.rally,poll);
    const peer=data.mention??null;
    if(peer!==null){
      requireThat(isId(peer)&&peer!==uid);
      requireThat(await first(db,'SELECT 1 FROM friends WHERE a=? AND b=?',...pair(uid,peer)),403);
    }
    const recent=await rate(db,'posts/'+uid,6);
    if(recent>2||data.turnstile)await verifyHuman(c,data.turnstile,'post');
    const key='post:'+id();
    const work=await publishChecked(c,'post',[title,content,game,video,...tags,...(poll?[poll.question,...poll.options]:[])],[
      stmt(db,`INSERT INTO posts(id,author,category,game,title,content,images,tags,video,created,search_ready,auto_title,mentioned,studio_key,studio_digest,poll,poll_until)
        VALUES(?,?,?,?,?,?,CASE WHEN
          (? IS NULL OR EXISTS(SELECT 1 FROM post_drafts WHERE id=? AND player=? AND revision=? AND expires>?))
          AND (? IS NULL OR EXISTS(SELECT 1 FROM friends WHERE a=? AND b=?))
          AND NOT EXISTS(SELECT 1 FROM private_stories WHERE author=? AND studio_key=?)
          AND (SELECT count(*) FROM uploads WHERE player=? AND private_story IS NULL AND path IN
          (SELECT value FROM json_each(?)))=? THEN ? END,?,?,?,1,?,?,?,?,?,?)`,key,uid,category,game,title,content,
        ref?.id??null,ref?.id??null,uid,ref?.revision??0,Date.now(),peer,...pair(uid,peer||''),uid,nonce,uid,
        JSON.stringify(paths),new Set(paths).size,JSON.stringify(images),JSON.stringify(tags),video,Date.now(),auto,peer,nonce,digest,
        poll?JSON.stringify(poll):'',poll?Date.now()+poll.hours*3600000:0),
      ...(ref?[stmt(db,'DELETE FROM post_drafts WHERE id=? AND player=? AND revision=?',ref.id,uid,ref.revision)]:[]),
      indexPost(db,key),
      publishImages(db,paths),
      ...(ref?[shortenUnused(db,uid)]:[]),
      ...(data.rally?[rallyInsert(db,key,category,game,data.rally)]:[]),
      ...(peer?[stmt(db,`INSERT INTO notices(recipient,actor,target,kind,body,created)
        SELECT ?,?,?,'post_mention',?,? FROM friends f WHERE f.a=? AND f.b=? RETURNING recipient`,
        peer,uid,key,title,Date.now(),...pair(uid,peer))]:[]),
      stmt(db,articles+'WHERE t.id=?',uid,key)
    ]).catch(error=>{
      // D1's NOT NULL guard on images also rolls back raced draft updates
      // and friendship changes. A concurrent duplicate can be retried.
      requireThat(!/constraint failed: posts\.(images|author|studio_key)/i.test(error.message),409);
      throw error;
    });
    if(peer&&work.at(-2).results.length)signal(c,'community',peer);
    signalStories(c,uid);
    announceStory(c,uid,key);
    const item=post(work.at(-1).results[0],uid);
    if(data.rally)item.rally=(await rallyCards(db,uid,[key],true)).get(key);
    return c.json({post:item});
  });
  app.put('/posts/:id',async c=>{
    const db=c.env.DB,uid=member(c),key=c.req.param('id'),data=await body(c);
    requireThat(!c.get('muted'),423);
    requireThat(Array.isArray(data.tags)&&data.tags.length<=5);
    const tags=[...new Set(data.tags.map(t=>clean(t,20)))];
    requireThat(data.revision===null||typeof data.revision==='string');
    const previous=await first(db,'SELECT author,game,category,video,images,poll,edited,EXISTS(SELECT 1 FROM rallies WHERE post=posts.id) AS planned FROM posts WHERE id=?',key);
    requireThat(previous?.author===uid,403);
    requireThat((previous.edited?iso(previous.edited):null)===data.revision,409);
    const now=Math.max(Date.now(),(previous.edited||0)+1);
    await rate(db,'edit-post/'+uid,6);
    const category=data.type??previous.category;
    const game=data.gameName===undefined?previous.game:clean(data.gameName,80,true);
    const changed=category!==previous.category||game!==previous.game;
    requireThat(!changed||!previous.planned,409);
    const media=data.attachments;
    const images=media?media.images:JSON.parse(previous.images);
    const video=media?clean(media.videoUrl??'',2048,true):previous.video;
    if(media)await ownMedia(db,uid,images,video);
    requireThat(data.poll===undefined,409);
    const poll=previous.poll?JSON.parse(previous.poll):null;
    const {title,content,auto}=postCopy(data,category,game,images,video,previous.planned,poll);
    const paths=mediaPaths(images,video),owned=JSON.stringify(paths);
    const oldPaths=JSON.stringify(mediaPaths(JSON.parse(previous.images),previous.video));
    const encoded=JSON.stringify(images);
    const edits=await publishChecked(c,'post',[title,content,game,video,...tags],[
      stmt(db,`UPDATE posts SET title=?,auto_title=?,content=?,tags=?,edited=?,featured=0,pinned_until=0,search_ready=1,category=?,game=?,video=?,
          images=CASE WHEN (SELECT count(*) FROM uploads WHERE player=? AND private_story IS NULL AND path IN (SELECT value FROM json_each(?)))=? THEN ? END
        WHERE id=? AND author=? AND edited IS ?
          AND (?=0 OR NOT EXISTS(SELECT 1 FROM squads WHERE recruit_post=posts.id)) RETURNING id`,
        title,auto,content,JSON.stringify(tags),now,category,game,video,uid,owned,new Set(paths).size,encoded,
        key,uid,previous.edited,+changed),
      stmt(db,'DELETE FROM draft_images WHERE changes()>0 AND path IN (SELECT value FROM json_each(?))',owned),
      ...retireReplaced(db,uid,oldPaths),
      stmt(db,'DELETE FROM post_search WHERE post=?',key),
      indexPost(db,key),
      stmt(db,articles+'WHERE t.id=?',uid,key)
    ],key);
    const next=edits.at(-1);
    requireThat(edits[0].results.length&&next.results.length,409);
    if(media&&oldPaths!==owned)await collectImages(c.env);
    signal(c,'community',uid);
    signalStories(c,uid);
    return c.json({post:post(next.results[0],uid)});
  });
  app.delete('/posts/:id',async c=>{
    const db=c.env.DB, uid=member(c), key=c.req.param('id');
    const result=await db.batch(deletePost(db,key,uid));
    requireThat(result.at(-1).results.length,403);
    signalStories(c,uid);
    await collectImages(c.env);
    return c.json({success:true});
  });
  app.post('/posts/:id/view',async c=>{
    const changed=await first(c.env.DB,'UPDATE posts SET views=views+1 WHERE id=? RETURNING views',c.req.param('id'));
    requireThat(changed,404);
    return c.json(changed);
  });
  mountComments(app);
  for (const [action,value] of [['like',1],['dislike',-1]]) app.post('/posts/:id/'+action,async c=>{
    const db=c.env.DB,uid=member(c),key=c.req.param('id');
    const result=await db.batch([
      stmt(db,`INSERT INTO votes(post,player,vote) SELECT id,?,? FROM posts WHERE id=?
        ON CONFLICT(post,player) DO UPDATE SET vote=CASE WHEN vote=excluded.vote THEN 0 ELSE excluded.vote END`,uid,value,key),
      stmt(db,`DELETE FROM notices WHERE target=? AND actor=? AND kind='like' RETURNING recipient`,key,uid),
      stmt(db,notify+`AND EXISTS(SELECT 1 FROM votes WHERE post=? AND player=? AND vote=1) RETURNING recipient`,uid,'like','',Date.now(),key,uid,key,uid),
      ...learnPost(db,uid,key,'like'),
      stmt(db,articles+'WHERE t.id=?',uid,key)
    ]);
    const item=result.at(-1).results[0];
    requireThat(item,404);
    const notice=result[1].results[0]||result[2].results[0];
    if(notice)signal(c,'community',notice.recipient);
    return c.json({likes:item.likes,dislikes:item.dislikes,isLiked:item.mine===1,isDisliked:item.mine===-1});
  });
  app.get('/bookmarks',async c=>{
    const uid=member(c);
    const bookmarks=await rows(c.env.DB,'SELECT post AS id FROM bookmarks WHERE player=? ORDER BY created DESC',uid);
    return c.json({bookmarks});
  });
  app.post('/bookmarks/:id',async c=>{
    const db=c.env.DB,uid=member(c),key=c.req.param('id');
    const [changed]=await db.batch([
      stmt(db,`INSERT INTO bookmarks(post,player,created) SELECT id,?,? FROM posts WHERE id=?
        ON CONFLICT(player,post) DO UPDATE SET created=0 RETURNING created`,uid,Date.now(),key),
      stmt(db,'DELETE FROM bookmarks WHERE player=? AND post=? AND created=0',uid,key),
      ...learnPost(db,uid,key,'save')
    ]);
    requireThat(changed.results.length,404);
    return c.json({isBookmarked:!!changed.results[0].created});
  });
  app.on(['GET','POST'],'/posts/:id/reactions',async c=>{
    const db=c.env.DB,uid=c.get('user')||'',key=c.req.param('id');
    if(c.req.method==='POST') {
      member(c);
      const {emoji}=await body(c);
      requireThat(emojis.includes(emoji));
      const changed=await first(db,`INSERT INTO reactions(post,player,emoji) SELECT id,?,? FROM posts WHERE id=?
        ON CONFLICT(post,player,emoji) DO UPDATE SET enabled=1-enabled RETURNING enabled`,uid,emoji,key);
      requireThat(changed,404);
    }
    const result=await rows(db,`SELECT emoji,COUNT(*) AS n, MAX(player=?) AS mine FROM reactions
      WHERE post=? AND enabled=1 GROUP BY emoji`,uid,key);
    const reactions=Object.fromEntries(result.map(r=>[r.emoji,{count:r.n,users:r.mine?[uid]:[]}]));
    return c.json({reactions});
  });
  app.get('/notifications',async c=>{
    const uid=member(c);
    const list=await rows(c.env.DB,`SELECT n.*,p.name,p.avatar FROM notices n JOIN players p ON p.id=n.actor
      WHERE recipient=? AND ${visibleTo('n.actor')}
        AND (n.comment_id IS NULL OR EXISTS (SELECT 1 FROM posts t WHERE t.id=n.target AND ${visibleTo('t.author')}))
      ORDER BY n.created DESC,n.id DESC LIMIT 100`,uid,uid,uid,uid,uid);
    return c.json({notifications:list.map(n=>({id:String(n.id),type:n.kind,actorId:n.actor,
      actorName:n.name,actorAvatar:n.avatar,targetId:n.target,...(n.comment_id&&{commentId:n.comment_id}),content:n.body,timestamp:iso(n.created),read:!!n.seen}))});
  });
  app.post('/notifications/read-all',async c=>{
    await run(c.env.DB,'UPDATE notices SET seen=1 WHERE recipient=? AND seen=0',member(c));
    return c.json({success:true});
  });
  app.post('/notifications/:id/read',async c=>{
    await run(c.env.DB,'UPDATE notices SET seen=1 WHERE recipient=? AND id=?',member(c),c.req.param('id'));
    return c.json({success:true});
  });
}
