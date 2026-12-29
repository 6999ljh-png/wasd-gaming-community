import {body,clean,clipPath,first,hash,id,isId,iso,member,mediaPaths,ownMedia,rate,requireThat,rows,stmt} from './db.mjs';
import {classify} from './screen.mjs';
import {verifyHuman} from './challenge.mjs';
import {collectImages,referenced} from './images.mjs';
import {announceStory} from './story-delivery.mjs';
import {signal} from './live.mjs';
import {lifetime,limited,privateKey} from './story-access.mjs';

// Never expand the audience on the server. If a selected contact is gone
// or restricted, reject the whole write and let the author review the list.
const recipients=`SELECT value FROM json_each(?) WHERE
  EXISTS(SELECT 1 FROM friends WHERE a=min(?,value) AND b=max(?,value))
  AND NOT EXISTS(SELECT 1 FROM story_contacts WHERE player=? AND peer=value AND limited=1)
  AND NOT EXISTS(SELECT 1 FROM blocks WHERE (player=? AND peer=value) OR (peer=? AND player=value))`;
const activeReaders=(db,author,story,now)=>stmt(db,`SELECT p.id FROM players p JOIN story_grants g ON g.viewer=p.id
  JOIN private_stories s ON s.id=g.story WHERE s.author=? AND s.id=? AND p.seen>?
  AND NOT EXISTS(SELECT 1 FROM story_contacts x WHERE x.player=p.id AND x.peer=s.author AND x.mode='hidden')
  ORDER BY p.seen DESC,p.id LIMIT 16`,author,story,now-125000);

async function create(c){
  const uid=member(c),db=c.env.DB,data=await body(c);
  requireThat(!c.get('muted'),423);
  const {owner,scope,viewers,studioKey,images=[],tags=[]}=data;
  requireThat(owner===uid,403);
  requireThat(isId(studioKey)&&['friends','selected','self'].includes(scope));
  requireThat(Array.isArray(viewers)&&viewers.length<=1000&&viewers.every(v=>isId(v)&&v!==uid));
  requireThat((scope==='self')===(viewers.length===0)&&new Set(viewers).size===viewers.length);
  const content=clean(data.content??'',1000,true),video=clean(data.videoUrl??'',120,true);
  const game=clean(data.gameName??'',80,true);
  requireThat(Array.isArray(tags)&&tags.length<=5&&Array.isArray(images)&&images.length<=9);
  const topics=[...new Set(tags.map(t=>clean(t,20)))];
  requireThat(!video||(!images.length&&clipPath(video)));
  requireThat(content||images.length||video);
  const audience=JSON.stringify(viewers.slice().sort());
  const digest=await hash(JSON.stringify([scope,audience,content,game,images,video,topics]));
  const previous=await first(db,'SELECT id,digest,created,withdrawn FROM private_stories WHERE author=? AND studio_key=?',uid,studioKey);
  if(previous){
    requireThat(previous.digest===digest&&!previous.withdrawn&&previous.created>Date.now()-lifetime,409);
    return c.json({id:previous.id,recovered:true});
  }
  await ownMedia(db,uid,images,video);
  const paths=mediaPaths(images,video),files=JSON.stringify(paths);
  requireThat(new Set(paths).size===paths.length);
  // Apply the same narrow safety rules without putting private text into
  // the public moderation queue, search index, analytics or notifications.
  requireThat(!classify([content,game,...topics]),406);
  const recent=await rate(db,'posts/'+uid,6);
  if(recent>2||data.turnstile)await verifyHuman(c,data.turnstile,'post');
  const key='moment:'+id(),now=Date.now();
  const checks=[audience,uid,uid,uid,uid,uid];
  const results=await db.batch([
    stmt(db,`INSERT INTO private_stories(id,author,studio_key,digest,scope,game,content,images,video,tags,created)
      SELECT ?,?,?,?,?,?,?,?,?,?,?
      WHERE NOT EXISTS(SELECT 1 FROM posts WHERE author=? AND studio_key=?)
        AND (SELECT count(*) FROM (${recipients}))=?
        AND (SELECT count(*) FROM uploads u JOIN draft_images d ON d.path=u.path
          WHERE u.player=? AND u.private_story IS NULL AND d.expires>? AND u.path IN (SELECT value FROM json_each(?))
            AND NOT ${referenced}
            AND NOT EXISTS(SELECT 1 FROM post_drafts pd WHERE pd.player=u.player AND pd.expires>? AND instr(pd.payload,u.path)>0)
        )=? RETURNING id`,
      key,uid,studioKey,digest,scope,game,content,JSON.stringify(images),video,JSON.stringify(topics),now,
      uid,studioKey,...checks,viewers.length,uid,now,files,now,paths.length),
    stmt(db,`INSERT INTO story_grants(story,viewer)
      SELECT ?,value FROM json_each(?) WHERE EXISTS(SELECT 1 FROM private_stories WHERE id=? AND author=?)`,
      key,audience,key,uid),
    stmt(db,`UPDATE uploads SET private_story=? WHERE player=? AND path IN (SELECT value FROM json_each(?))
      AND EXISTS(SELECT 1 FROM private_stories WHERE id=?)`,key,uid,files,key),
    stmt(db,`UPDATE draft_images SET expires=? WHERE path IN (SELECT path FROM uploads WHERE private_story=?)`,now+lifetime,key),
    stmt(db,'DELETE FROM private_stories WHERE id IN (SELECT id FROM private_stories WHERE created<=? ORDER BY created LIMIT 40)',now-lifetime),
    activeReaders(db,uid,key,now)
  ]).catch(error=>{
    requireThat(!/UNIQUE constraint failed: private_stories/i.test(error.message),409);
    throw error;
  });
  requireThat(results[0].results.length,409);
  signal(c,'stories',uid,...results.at(-1).results.map(p=>p.id));
  if(scope!=='self')announceStory(c,uid,key);
  return c.json({id:key,expires:now+lifetime});
}

export async function privateDetail(c,uid,key){
  const db=c.env.DB,now=Date.now();
  const item=await first(db,limited+`SELECT t.*,p.name,p.avatar,
      (SELECT count(*) FROM story_grants g WHERE g.story=t.id AND g.liked=1) AS likes,
      (SELECT liked FROM story_grants g WHERE g.story=t.id AND g.viewer=?) AS mine,
      CASE WHEN t.author=? THEN (SELECT json_group_array(viewer) FROM story_grants WHERE story=t.id) END AS audience
    FROM private_stories t JOIN players p ON p.id=t.author WHERE t.id IN (SELECT id FROM limited WHERE id=?)`,
    uid,now,uid,uid,key);
  requireThat(item,404);
  return c.json({post:{
    id:item.id,userId:item.author,author:{id:item.author,name:item.name,avatar:item.avatar,level:1},
    gameName:item.game,type:'discussion',createdAt:iso(item.created),content:item.content,
    title:'',autoTitle:true,images:JSON.parse(item.images),videoUrl:item.video,tags:JSON.parse(item.tags),
    likes:item.likes,likedBy:item.mine?[uid]:[],dislikedBy:[],dislikes:0,comments:0,views:0,
    visibility:item.scope,expires:item.created+lifetime,
    ...(item.author===uid&&{audience:JSON.parse(item.audience)})
  }});
}

async function withdraw(c){
  const uid=member(c),key=c.req.param('id'),db=c.env.DB,now=Date.now();
  requireThat((await body(c)).owner===uid,403);
  requireThat(privateKey(key),404);
  // Keep only the request key and digest until expiry so a delayed retry
  // cannot re-publish a withdrawn story. Revoke media before collecting KV.
  const [readers,removed]=await db.batch([
    activeReaders(db,uid,key,now),
    stmt(db,`UPDATE private_stories SET withdrawn=1,content='',game='',images='[]',video='',tags='[]'
      WHERE id=? AND author=? RETURNING id`,key,uid),
    stmt(db,`DELETE FROM story_grants WHERE story=? AND EXISTS(SELECT 1 FROM private_stories WHERE id=? AND author=?)`,key,key,uid),
    stmt(db,`DELETE FROM story_reply_links WHERE story=? AND EXISTS(SELECT 1 FROM private_stories WHERE id=? AND author=?)`,key,key,uid),
    stmt(db,'UPDATE draft_images SET expires=0 WHERE path IN (SELECT path FROM uploads WHERE private_story=? AND player=?)',key,uid)
  ]);
  requireThat(removed.results.length,404);
  signal(c,'stories',uid,...readers.results.map(p=>p.id));
  await collectImages(c.env);
  return c.json({success:true});
}

// Deliberately separate from the capped tray. Only the signed-in author
// can page through their own active stories, including "only me".
async function ownStories(c){
  const uid=member(c),now=Date.now(),cursor=c.req.query('before');
  const [created,last,...extra]=cursor?.split('_')||[];
  if(cursor!==undefined)requireThat(!extra.length&&/^\d{1,15}$/.test(created)&&privateKey(last));
  const list=await rows(c.env.DB,`SELECT id,created,scope,substr(content,1,64) AS preview,
    (video<>'') AS clip,json_array_length(images) AS photos
    FROM private_stories WHERE author=? AND withdrawn=0 AND created>? AND created<=?
      AND (created,id)<(?,?) ORDER BY created DESC,id DESC LIMIT 41`,
    uid,now-lifetime,now,created?Number(created):now+1,last||'');
  const page=list.slice(0,40),tail=page.at(-1);
  return c.json({owner:uid,now,items:page.map(({created,...row})=>({...row,expires:created+lifetime})),
    next:list.length>40?tail.created+'_'+tail.id:null});
}

export function mountPrivateStories(app){
  app.get('/forum/stories/own',ownStories);
  app.post('/forum/stories',create);
  app.delete('/forum/stories/:id',withdraw);
  app.put('/forum/stories/:id/heart',async c=>{
    const uid=member(c),db=c.env.DB,key=c.req.param('id');
    const {owner,liked}=await body(c);
    requireThat(owner===uid,403);
    requireThat(privateKey(key)&&typeof liked==='boolean');
    requireThat(!liked||!c.get('muted'),423);
    const [saved,counts]=await db.batch([
      stmt(db,limited+`UPDATE story_grants SET liked=?,seen=1 WHERE viewer=? AND story=?
        AND EXISTS(SELECT 1 FROM limited WHERE id=?) RETURNING liked`,uid,Date.now(),+liked,uid,key,key),
      stmt(db,'SELECT count(*) AS likes FROM story_grants WHERE story=? AND liked=1',key)
    ]);
    requireThat(saved.results.length,404);
    signal(c,'stories',uid);
    return c.json({isLiked:liked,likes:counts.results[0].likes});
  });
}
