import {body,first,isId,member,requireThat,rows,stmt} from './db.mjs';
import {signal} from './live.mjs';

const lifetime=72*3600000,limit=240;
const key=value=>typeof value==='string'&&value.startsWith('post:')&&isId(value.slice(5));

// Reuse the same gate for the tray, detail, private reads and quick replies.
// A follow is never enough. Re-adding a friend doesn't replay old posts.
// Start from contacts, then seek each author's recent range. Otherwise the
// global time index can scan the entire site to find a sparse friend's post.
const eligible=`WITH viewer(uid,at) AS (VALUES(?,?)),
  peers(peer,since) AS (
    SELECT b,created FROM friends JOIN viewer ON a=uid
    UNION ALL SELECT a,created FROM friends JOIN viewer ON b=uid
    UNION ALL SELECT uid,0 FROM viewer
  ), available AS (
    SELECT t.id,t.author,t.created,t.edited,t.game,v.uid FROM viewer v
    CROSS JOIN peers f CROSS JOIN posts t
    WHERE t.author=f.peer AND t.created>v.at-${lifetime} AND t.created<=v.at AND t.created>=f.since
      AND NOT EXISTS(SELECT 1 FROM blocks WHERE player=v.uid AND peer=f.peer)
      AND NOT EXISTS(SELECT 1 FROM blocks WHERE player=f.peer AND peer=v.uid)
      AND NOT EXISTS(SELECT 1 FROM feed_hidden WHERE player=v.uid AND post=t.id)
      AND NOT EXISTS(SELECT 1 FROM restrictions WHERE player=f.peer AND kind='ban' AND expires>v.at)
  ) `;

// One compact index in the regular friends refresh, no post bodies, media,
// viewing history of other players or private chat content.
export function storyIndex(db,uid,now){
  const weekAgo=now-7*86400000;
  return stmt(db,eligible+`, newest AS (
    SELECT * FROM available ORDER BY created DESC,id DESC LIMIT ${limit}
  ) SELECT a.id,a.author,a.created,a.edited,a.game,
    (a.author=a.uid OR r.post IS NOT NULL) AS seen,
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

// The read history of a former friendship is no longer useful to either player.
export function forgetStoryPair(db,uid,peer){
  return stmt(db,`DELETE FROM story_reads WHERE
    (viewer=? AND post IN (SELECT id FROM posts WHERE author=?)) OR
    (viewer=? AND post IN (SELECT id FROM posts WHERE author=?))`,uid,peer,peer,uid);
}

export function storyMessage(db,uid,peer,id,text,story,now){
  requireThat(key(story));
  return stmt(db,eligible+`INSERT OR IGNORE INTO messages(id,sender,recipient,content,created,story_post)
    SELECT ?,uid,author,?,?,id FROM available WHERE id=? AND author=? AND author<>uid`,
    uid,now,id,text,now,story,peer);
}

export function mountFriendStories(app,articles,post){
  app.get('/forum/stories/:id',async c=>{
    const uid=member(c),id=c.req.param('id');
    requireThat(key(id),404);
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
    // Use only the IDs in the view the user actually acknowledged. A post
    // published concurrently must remain unread, even for "mark all read".
    const [changed]=await db.batch([
      stmt(db,eligible+`INSERT OR IGNORE INTO story_reads(viewer,post,expires)
        SELECT uid,id,created+${lifetime} FROM available
        WHERE author<>uid AND id IN (SELECT value FROM json_each(?))`,uid,now,JSON.stringify(ids)),
      stmt(db,`DELETE FROM story_reads WHERE rowid IN (
        SELECT rowid FROM story_reads WHERE expires<=? ORDER BY expires LIMIT 100)`,now)
    ]);
    if(changed.meta.changes)signal(c,'stories',uid);
    return c.json({success:true});
  });
}
