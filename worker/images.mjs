import { first, media, rows, run, stmt } from './db.mjs';

// Reserve an immutable key before the external write. A crash cannot leave
// an untracked image. Visibility and cancellation of cleanup commit together.
export async function saveImage({DB,IMAGES},path,bytes,player) {
  const now=Date.now();
  await run(DB,'INSERT INTO image_cleanup(path,due) VALUES(?,?)',path,now+3600000);
  await IMAGES.put(path,bytes);
  await DB.batch([
    stmt(DB,'INSERT INTO uploads(path,player,created) VALUES(?,?,?)',path,player,now),
    stmt(DB,'DELETE FROM image_cleanup WHERE path=?',path),
  ]);
}

// KV may still have a cached value after deletion. Only an existing D1
// upload grants access. Never cache a missing key before its first write.
export async function imageData({DB,IMAGES},path) {
  if (!media(path) || !await first(DB,'SELECT 1 FROM uploads WHERE path=?',path)) return null;
  return IMAGES.get(path,'arrayBuffer');
}

// A single invocation stays under the Workers Free subrequest limit. Rows are
// removed only after a successful KV delete. Later uploads, logins or account
// closures retry interrupted work, including large batches of old images.
export async function collectImages({DB,IMAGES}) {
  try {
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
