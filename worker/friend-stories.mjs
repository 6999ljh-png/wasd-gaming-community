import {body,first,member,requireThat,rows,stmt} from './db.mjs';
import {signal} from './live.mjs';
import {eligible,lifetime,limited,postKey,privateKey} from './story-access.mjs';
import {mountPrivateStories,privateDetail} from './private-stories.mjs';
import {mountStoryPush} from './story-push.mjs';
import {mountStoryOptions} from './story-options.mjs';

const limit=240;
const key=v=>postKey(v)||privateKey(v);

// One compact index in the regular friends refresh, no post bodies, media,
// viewing history of other players or private chat content.
export function storyIndex(db,uid,now,hasFriends=true){
  const weekAgo=now-7*86400000;
  const source=hasFriends?eligible:limited;
  return stmt(db,source+`, newest AS (
    SELECT * FROM ${hasFriends?'available':'limited'} ORDER BY created DESC,id DESC LIMIT ${limit}
  ) SELECT a.id,a.author,a.created,a.edited,a.game,
    (a.author=a.uid OR a.opened=1 OR r.post IS NOT NULL) AS seen,
    (EXISTS(SELECT 1 FROM recent_teammates x WHERE x.player=a.uid AND x.peer=a.author AND x.paired_at>?)
      OR EXISTS(SELECT 1 FROM messages m WHERE m.sender=a.uid AND m.recipient=a.author AND m.created>?)
      OR EXISTS(SELECT 1 FROM comments c WHERE c.post=a.id AND c.author=a.uid)) AS recent
    FROM newest a LEFT JOIN story_reads r ON r.viewer=a.uid AND r.post=a.id
    ORDER BY a.created DESC,a.id DESC`,uid,now,weekAgo,weekAgo);
}

// Only a generic invalidation goes to recently connected contacts. The normal
// presence refresh handles sleeping phones, bursts and larger friend lists.
export function signalStories(c,uid){
  if(!c.env.SIGNALS)return;
  const active=rows(c.env.DB,`WITH contacts(peer) AS (
    SELECT b FROM friends WHERE a=? UNION ALL SELECT a FROM friends WHERE b=?
  ) SELECT p.id FROM contacts JOIN players p ON p.id=peer
    WHERE p.seen>? ORDER BY p.seen DESC,p.id LIMIT 16`,uid,uid,Date.now()-125000);
  c.executionCtx.waitUntil(active.then(list=>signal(c,'stories',uid,...list.map(row=>row.id))).catch(()=>{}));
}

export function storyMessage(db,uid,peer,id,text,story,now){
  requireThat(key(story));
  const personal=privateKey(story);
  const commands=[stmt(db,eligible+`INSERT OR IGNORE INTO messages(id,sender,recipient,content,created,story_post)
    SELECT ?,uid,author,?,?,${personal?'NULL':'id'} FROM available WHERE id=? AND author=? AND author<>uid`,
    uid,now,id,text,now,story,peer)];
  // Keep the text independent of the ephemeral reference, even on restore.
  if(personal)commands.push(stmt(db,`INSERT INTO story_reply_links(sender,message,story)
    SELECT ?,?,? WHERE changes()=1`,uid,id,story));
  return commands;
}

export function mountFriendStories(app,articles,post){
  mountStoryOptions(app);
  mountStoryPush(app);
  mountPrivateStories(app);
  app.get('/forum/stories/:id',async c=>{
    const uid=member(c),id=c.req.param('id');
    requireThat(key(id),404);
    if(privateKey(id))return privateDetail(c,uid,id);
    const row=await first(c.env.DB,eligible+articles+'WHERE t.id IN (SELECT id FROM available WHERE id=?)',
      uid,Date.now(),uid,id);
    requireThat(row,404);
    return c.json({post:post(row,uid)});
  });
  app.put('/forum/stories/read',async c=>{
    const uid=member(c),db=c.env.DB,now=Date.now();
    const {owner,ids}=await body(c);
    requireThat(uid===owner,403);
    requireThat(Array.isArray(ids)&&ids.length>0&&ids.length<=limit&&ids.every(key));
    // Mark only the IDs that were visible. Newer posts remain unread.
    const changes=[];
    if(ids.some(postKey))changes.push(stmt(db,eligible+`INSERT OR IGNORE INTO story_reads(viewer,post,expires)
        SELECT uid,id,created+${lifetime} FROM available
        WHERE author<>uid AND id IN (SELECT value FROM json_each(?))`,uid,now,JSON.stringify(ids.filter(postKey))));
    if(ids.some(privateKey))changes.push(stmt(db,limited+`UPDATE story_grants SET seen=1
        WHERE viewer=? AND seen=0 AND story IN (SELECT id FROM limited WHERE id IN (SELECT value FROM json_each(?)))`,
        uid,now,uid,JSON.stringify(ids.filter(privateKey))));
    const results=await db.batch([...changes,
      stmt(db,`DELETE FROM story_reads WHERE rowid IN (
        SELECT rowid FROM story_reads WHERE expires<=? ORDER BY expires LIMIT 100)`,now)
    ]);
    if(results.slice(0,-1).some(r=>r.meta.changes))signal(c,'stories',uid);
    return c.json({success:true});
  });
}
