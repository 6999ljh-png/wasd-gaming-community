import {mountComments} from './comments.mjs';
import { indexPost, pageOfPosts } from './post-search.mjs';
import { publishChecked } from './screen.mjs';
import { signal } from './live.mjs';
import { author, body, clean, first, id, iso, member, ownMedia, rate, requireThat, rows, run, stmt } from './db.mjs';

import { verifyHuman } from './challenge.mjs';
import { collectImages, deletePost, publishImages } from './images.mjs';
import { visibleTo } from './social.mjs';
const selection=`t.*,p.name,p.avatar,
  (SELECT count(*) FROM comments WHERE post=t.id) AS comments,
  (SELECT count(*) FROM votes WHERE post=t.id AND vote=1) AS likes,
  (SELECT count(*) FROM votes WHERE post=t.id AND vote=-1) AS dislikes,
  (SELECT vote FROM votes WHERE post=t.id AND player=?) AS mine
  FROM posts t JOIN players p ON p.id=t.author `;

const articles='SELECT '+selection;
function post(row,uid) {
  return {id:row.id,author:author(row),userId:row.author,type:row.category,gameName:row.game,
    title:row.title,content:row.content,images:JSON.parse(row.images),tags:JSON.parse(row.tags),
    videoUrl:row.video,createdAt:iso(row.created),...(row.edited&&{editedAt:iso(row.edited)}),views:row.views,comments:row.comments,
    likes:row.likes,dislikes:row.dislikes,likedBy:row.mine===1?[uid]:[],dislikedBy:row.mine===-1?[uid]:[]};
}
const notify=`INSERT INTO notices(recipient,actor,target,kind,body,created)
  SELECT author,?,id,?,?,? FROM posts WHERE id=? AND author<>? `;
const emojis=['👍','😂','😭','🔥','💯','👏'];

export function mountForum(app) {
  app.use('/posts/:id/*',async(c,next)=>{
    const uid=c.get('user');
    if(uid) requireThat(await first(c.env.DB,'SELECT 1 FROM posts t WHERE id=? AND '+visibleTo('t.author'),
      c.req.param('id'),uid,uid),404);
    await next();
  });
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
    return c.json({post:post(row,uid)});
  });
  app.post('/posts',async c=>{
    const db=c.env.DB,uid=member(c);
    const data=await body(c);
    const title=clean(data.title,100),content=clean(data.content,5000),game=clean(data.gameName??'',80,true);
    const video=clean(data.videoUrl??'',2048,true),category=data.type||'discussion';
    requireThat(!video || (URL.canParse(video)&&new URL(video).protocol==='https:'));
    requireThat(['team','discussion','guide','highlight'].includes(category));
    requireThat(Array.isArray(data.tags??[]) && (data.tags??[]).length<=5);
    const tags=[...new Set((data.tags??[]).map(t=>clean(t,20)))],images=data.images??[];
    await ownMedia(db,uid,images);
    const recent=await rate(db,'posts/'+uid,6);
    if(recent>2||data.turnstile)await verifyHuman(c,data.turnstile,'post');
    const key='post:'+id();
    const [,,,list]=await publishChecked(c,'post',[title,content,game,video,...tags],[
      stmt(db,`INSERT INTO posts(id,author,category,game,title,content,images,tags,video,created,search_ready) VALUES(?,?,?,?,?,?,CASE WHEN (SELECT count(*) FROM uploads WHERE player=? AND path IN
          (SELECT value FROM json_each(?)))=? THEN ? END,?,?,?,1)`,key,uid,category,game,title,content,uid,
        JSON.stringify(images),new Set(images).size,JSON.stringify(images),JSON.stringify(tags),video,Date.now()),
      indexPost(db,key),
      publishImages(db,images),
      stmt(db,articles+'WHERE t.id=?',uid,key)
    ]);
    return c.json({post:post(list.results[0],uid)});
  });
  app.put('/posts/:id',async c=>{
    const db=c.env.DB,uid=member(c),key=c.req.param('id'),data=await body(c);
    requireThat(!c.get('muted'),423);
    const title=clean(data.title,100),content=clean(data.content,5000);
    requireThat(Array.isArray(data.tags)&&data.tags.length<=5);
    const tags=[...new Set(data.tags.map(t=>clean(t,20)))];
    requireThat(data.revision===null||typeof data.revision==='string');
    const previous=await first(db,'SELECT author,game,video,edited FROM posts WHERE id=?',key);
    requireThat(previous?.author===uid,403);
    requireThat((previous.edited?iso(previous.edited):null)===data.revision,409);
    const now=Math.max(Date.now(),(previous.edited||0)+1);
    await rate(db,'edit-post/'+uid,6);
    // Only text and tags are editable. Keep media ownership, likes, creation
    // time and search results consistent even with two open editor tabs.
    const [updated,,,next]=await publishChecked(c,'post',[title,content,previous.game,previous.video,...tags],[
      stmt(db,`UPDATE posts SET title=?,content=?,tags=?,edited=?,search_ready=1
        WHERE id=? AND author=? AND edited IS ? RETURNING id`,title,content,JSON.stringify(tags),now,key,uid,previous.edited),
      stmt(db,'DELETE FROM post_search WHERE post=?',key),
      indexPost(db,key),
      stmt(db,articles+'WHERE t.id=?',uid,key)
    ],key);
    requireThat(updated.results.length&&next.results.length,409);
    signal(c,'community',uid);
    return c.json({post:post(next.results[0],uid)});
  });
  app.delete('/posts/:id',async c=>{
    const db=c.env.DB, uid=member(c), key=c.req.param('id');
    const result=await db.batch(deletePost(db,key,uid));
    requireThat(result.at(-1).results.length,403);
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
      stmt(db,'DELETE FROM bookmarks WHERE player=? AND post=? AND created=0',uid,key)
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
