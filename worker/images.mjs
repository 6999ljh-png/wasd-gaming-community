import { first, media, rows, run, stmt } from './db.mjs';

// Reserve an immutable key before the external write. A crash cannot leave
// an untracked image. Visibility and cancellation of cleanup commit together.
export async function saveImage({DB,IMAGES},path,bytes,player) {
  const now=Date.now();
  await run(DB,'INSERT INTO image_cleanup(path,due) VALUES(?,?)',path,now+3600000);
  await IMAGES.put(path,bytes);
  await DB.batch([
    stmt(DB,'INSERT INTO uploads(path,player,created) VALUES(?,?,?)',path,player,now),
    stmt(DB,'INSERT INTO draft_images(path,expires) VALUES(?,?)',path,now+86400000),
    stmt(DB,'DELETE FROM image_cleanup WHERE path=?',path),
  ]);
}

// A reference is the source of truth, including for pre-upgrade images.
// A new draft can be previewed only in its uploader's active session.
const referenced=`(EXISTS (SELECT 1 FROM players WHERE avatar=u.path)
  OR EXISTS (SELECT 1 FROM posts WHERE author=u.player AND instr(images,u.path)>0))`;
export async function imageData({DB,IMAGES},path,session='') {
  if(!media(path)) return null;
  const now=Date.now();
  const allowed=await first(DB,`SELECT 1 FROM uploads u WHERE u.path=? AND (${referenced} OR EXISTS(
    SELECT 1 FROM draft_images d JOIN sessions s ON s.player=u.player
      WHERE d.path=u.path AND d.expires>? AND s.token_hash=? AND s.expires>?))`,path,now,session,now);
  return allowed?IMAGES.get(path,'arrayBuffer'):null;
}

// Refuse to publish a path that was retired between the ownership check and
// the final D1 batch. A NULL value aborts the transaction on NOT NULL columns.
export function publishImages(db,paths) {
  return stmt(db,'DELETE FROM draft_images WHERE path IN (SELECT value FROM json_each(?))',JSON.stringify(paths));
}

// Public media can also be in an independently saved draft. When its last
// public reference goes away, restore private access for that draft only.
function protectDrafts(db,uid,retiring,...values){
  return stmt(db,`INSERT OR REPLACE INTO draft_images(path,expires)
    SELECT u.path,max(d.expires) FROM post_drafts d JOIN json_each(d.payload,'$.images') j
      JOIN uploads u ON u.path=j.value AND u.player=d.player
    WHERE d.player=? AND d.expires>? AND (${retiring}) GROUP BY u.path`,uid,Date.now(),...values);
}
const noDraft='NOT EXISTS(SELECT 1 FROM draft_images d WHERE d.path=u.path)';
const lastPost=`NOT EXISTS (SELECT 1 FROM players WHERE avatar=u.path)
  AND NOT EXISTS (SELECT 1 FROM posts WHERE author=u.player AND id<>? AND instr(images,u.path)>0)`;

export function deletePost(db,key,author) {
  return [
    protectDrafts(db,author,`EXISTS(SELECT 1 FROM posts t WHERE t.id=? AND t.author=u.player
      AND instr(t.images,u.path)>0) AND ${lastPost}`,key,key),
    stmt(db,`INSERT OR IGNORE INTO image_cleanup(path,due)
      SELECT u.path,0 FROM uploads u JOIN posts p ON p.author=u.player
      WHERE p.id=? AND p.author=? AND instr(p.images,u.path)>0
        AND ${noDraft} AND ${lastPost}`,key,author,key),
    stmt(db,`DELETE FROM uploads WHERE player=? AND path IN (SELECT path FROM image_cleanup WHERE due=0)
      AND path IN (SELECT j.value FROM posts p, json_each(p.images) j WHERE p.id=? AND p.author=?)`,author,key,author),
    stmt(db,'DELETE FROM notices WHERE target=? AND EXISTS(SELECT 1 FROM posts WHERE id=? AND author=?)',key,key,author),
    stmt(db,'DELETE FROM post_search WHERE post=? AND EXISTS(SELECT 1 FROM posts WHERE id=? AND author=?)',key,key,author),
    stmt(db,'DELETE FROM posts WHERE id=? AND author=? RETURNING id',key,author)
  ];
}

export function retireAvatar(db,uid,next) {
  const retiring=`u.path=(SELECT avatar FROM players WHERE id=u.player) AND u.path<>?
      AND NOT EXISTS (SELECT 1 FROM posts WHERE author=u.player AND instr(images,u.path)>0)`;
  return [
    protectDrafts(db,uid,retiring,next),
    stmt(db,`INSERT OR IGNORE INTO image_cleanup(path,due) SELECT u.path,0 FROM uploads u
      WHERE u.player=? AND ${noDraft} AND ${retiring}`,uid,next),
    stmt(db,`DELETE FROM uploads WHERE player=? AND path=(SELECT avatar FROM players WHERE id=?)
      AND path<>? AND path IN (SELECT path FROM image_cleanup WHERE due=0)`,uid,uid,next)
  ];
}

// A single invocation stays under the Workers Free subrequest limit. Rows are
// removed only after a successful KV delete. Later uploads, logins or account
// closures retry interrupted work, including large batches of old images.
export async function collectImages({DB,IMAGES}) {
  try {
    // Only automatically retire new uploads that never left the draft state.
    await DB.batch([
      stmt(DB,'DELETE FROM post_drafts WHERE id IN (SELECT id FROM post_drafts WHERE expires<=? LIMIT 50)',Date.now()),
      stmt(DB,`INSERT OR IGNORE INTO image_cleanup(path,due) SELECT u.path,0
        FROM draft_images d JOIN uploads u ON d.path=u.path WHERE d.expires<=? AND NOT ${referenced} LIMIT 16`,Date.now()),
      stmt(DB,`DELETE FROM uploads WHERE path IN (SELECT d.path FROM draft_images d JOIN image_cleanup c ON c.path=d.path
        WHERE c.due=0 AND d.expires<=? LIMIT 16)`,Date.now())
    ]);
    const due=await rows(DB,`SELECT path FROM image_cleanup c WHERE due<=?
      AND NOT EXISTS(SELECT 1 FROM uploads u WHERE u.path=c.path) ORDER BY due LIMIT 16`,Date.now());
    if (!due.length) return;
    const removed=[];
    await Promise.allSettled(due.map(async ({path})=>{
      if (!media(path)) return;
      await IMAGES.delete(path);
      removed.push(path);
    }));
    if (removed.length) await run(DB,'DELETE FROM image_cleanup WHERE path IN (SELECT value FROM json_each(?))',JSON.stringify(removed));
    if (removed.length!==due.length) console.warn(JSON.stringify({event:'image_cleanup_pending'}));
  } catch {
    console.warn(JSON.stringify({event:'image_cleanup_delayed'}));
  }
}

// This follows a successful optimistic edit. Never retire an image still
// referenced by another post, an avatar or an unexpired private draft.
export function retireReplaced(db,uid,previous){
  return [
    protectDrafts(db,uid,`u.path IN (SELECT value FROM json_each(?)) AND NOT ${referenced}`,previous),
    stmt(db,`INSERT OR IGNORE INTO image_cleanup(path,due)
      SELECT u.path,0 FROM uploads u WHERE u.player=? AND u.path IN (SELECT value FROM json_each(?))
        AND NOT ${referenced} AND ${noDraft}`,uid,previous),
    stmt(db,`DELETE FROM uploads WHERE player=? AND path IN (SELECT value FROM json_each(?))
      AND path IN (SELECT path FROM image_cleanup WHERE due=0)`,uid,previous)
  ];
}
