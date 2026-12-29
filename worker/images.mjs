import {canReadPrivateMedia,lifetime} from './story-access.mjs';
import { clipPath, first, media, requireThat, rows, run, stmt } from './db.mjs';

const mebibyte=1024*1024;
export const playerBudget=96*mebibyte,clipBudget=384*mebibyte;
const space=`COALESCE((SELECT sum(clip_bytes) FROM uploads WHERE player=? AND clip_bytes>0),0)+?<=?
  AND COALESCE((SELECT sum(clip_bytes) FROM uploads WHERE clip_bytes>0),0)+?<=?`;
// Reserve an immutable key before the external write. A crash cannot leave
// an untracked image. Visibility and cancellation of cleanup commit together.
export async function saveImage({DB,IMAGES},path,bytes,player) {
  const now=Date.now(),clip=clipPath(path),size=bytes.byteLength;
  const budget=[player,size,playerBudget,size,clipBudget];
  // Preflight before storing; repeat in the committing write to cover races.
  if(clip)requireThat(await first(DB,'SELECT 1 WHERE '+space,...budget),507);
  await run(DB,'INSERT INTO image_cleanup(path,due) VALUES(?,?)',path,now+3600000);
  await IMAGES.put(path,bytes);
  const [saved]=await DB.batch([
    clip?stmt(DB,`INSERT INTO uploads(path,player,created,clip_bytes) SELECT ?,?,?,? WHERE ${space} RETURNING path`,path,player,now,size,...budget):
      stmt(DB,'INSERT INTO uploads(path,player,created) VALUES(?,?,?) RETURNING path',path,player,now),
    stmt(DB,'INSERT INTO draft_images(path,expires) SELECT path,? FROM uploads WHERE path=?',now+86400000,path),
    stmt(DB,'DELETE FROM image_cleanup WHERE path=? AND EXISTS(SELECT 1 FROM uploads WHERE path=?)',path,path)
  ]);
  if(!saved.results.length){
    await run(DB,'UPDATE image_cleanup SET due=0 WHERE path=?',path);
    await collectImages({DB,IMAGES});
    requireThat(false,507);
  }
}

// A reference is the source of truth, including for pre-upgrade images.
// A new draft can be previewed only in its uploader's active session.
const inComments=`EXISTS (SELECT 1 FROM comments r WHERE r.image<>'' AND r.image=u.path AND r.author=u.player)`;
const inPost=`(instr(images,u.path)>0 OR video=u.path)`;
export const referenced=`(EXISTS (SELECT 1 FROM players WHERE avatar=u.path)
  OR ${inComments} OR EXISTS (SELECT 1 FROM posts WHERE author=u.player AND ${inPost}))`;
export async function imageData({DB,IMAGES},path,session='') {
  if(!media(path)&&!clipPath(path)) return null;
  const now=Date.now();
  const allowed=await first(DB,`SELECT 1 FROM uploads u WHERE u.path=? AND u.private_story IS NULL AND (${referenced} OR EXISTS(
    SELECT 1 FROM draft_images d JOIN sessions s ON s.player=u.player
      WHERE d.path=u.path AND d.expires>? AND s.token_hash=? AND s.expires>?))`,path,now,session,now);
  const visible=allowed||await canReadPrivateMedia(DB,path,session,now);
  return visible?IMAGES.get(path,'arrayBuffer'):null;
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
    SELECT u.path,max(d.expires) FROM post_drafts d JOIN json_each(
      json_insert(json_extract(d.payload,'$.images'),'$[#]',json_extract(d.payload,'$.videoUrl'))) j
      JOIN uploads u ON u.path=j.value AND u.player=d.player
    WHERE d.player=? AND d.expires>? AND (${retiring}) GROUP BY u.path`,uid,Date.now(),...values);
}
const noDraft='NOT EXISTS(SELECT 1 FROM draft_images d WHERE d.path=u.path)';
const lastPost=`NOT EXISTS (SELECT 1 FROM players WHERE avatar=u.path)
  AND NOT ${inComments} AND NOT EXISTS (SELECT 1 FROM posts WHERE author=u.player AND id<>? AND ${inPost})`;

export function deletePost(db,key,author) {
  return [
    protectDrafts(db,author,`EXISTS(SELECT 1 FROM posts t WHERE t.id=? AND t.author=u.player
      AND (instr(t.images,u.path)>0 OR t.video=u.path)) AND ${lastPost}`,key,key),
    stmt(db,`INSERT OR IGNORE INTO image_cleanup(path,due)
      SELECT u.path,0 FROM uploads u JOIN posts p ON p.author=u.player
      WHERE p.id=? AND p.author=? AND (instr(p.images,u.path)>0 OR p.video=u.path)
        AND ${noDraft} AND ${lastPost}`,key,author,key),
    stmt(db,`DELETE FROM uploads WHERE player=? AND path IN (SELECT path FROM image_cleanup WHERE due=0)
      AND path IN (SELECT j.value FROM posts p, json_each(json_insert(p.images,'$[#]',p.video)) j WHERE p.id=? AND p.author=?)`,author,key,author),
    stmt(db,'DELETE FROM notices WHERE target=? AND EXISTS(SELECT 1 FROM posts WHERE id=? AND author=?)',key,key,author),
    stmt(db,'DELETE FROM post_search WHERE post=? AND EXISTS(SELECT 1 FROM posts WHERE id=? AND author=?)',key,key,author),
    stmt(db,'DELETE FROM posts WHERE id=? AND author=? RETURNING id',key,author)
  ];
}

export function retireAvatar(db,uid,next) {
  const retiring=`u.path=(SELECT avatar FROM players WHERE id=u.player) AND u.path<>?
      AND NOT ${inComments} AND NOT EXISTS (SELECT 1 FROM posts WHERE author=u.player AND ${inPost})`;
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
    // A comment may be removed by its author, the thread owner, a staff
    // decision or a cascading delete. Restore any remaining private draft
    // before collecting its last attachment. Never sweep legacy uploads.
    await DB.batch([
      stmt(DB,'DELETE FROM private_stories WHERE id IN (SELECT id FROM private_stories WHERE created<=? ORDER BY created LIMIT 40)',Date.now()-lifetime),
      stmt(DB,'DELETE FROM post_drafts WHERE id IN (SELECT id FROM post_drafts WHERE expires<=? LIMIT 50)',Date.now()),
      stmt(DB,`INSERT OR IGNORE INTO draft_images(path,expires)
        SELECT u.path,coalesce((SELECT max(d.expires) FROM post_drafts d WHERE d.player=u.player AND
          instr(d.payload,u.path)>0),0) FROM uploads u WHERE u.in_comments=1 AND ${noDraft}
          AND NOT ${referenced} LIMIT 16`),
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
      if (!media(path)&&!clipPath(path)) return;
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
