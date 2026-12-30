import {missingNumber} from './wasd-numbers.mjs';

// This is the shared production D1. Only one checked version can win a
// cutover. Never strand a legacy login or an upload during the first switch.
export async function currentPublication(db) {
  const row=await db.prepare('SELECT manifest FROM wasd_publication WHERE id=1').first();
  return row ? JSON.parse(row.manifest) : null;
}

export async function activate(db,previous,release,origin) {
  const result=await db.prepare(`INSERT INTO wasd_publication (id,run,origin,manifest)
    SELECT 1,?1,?2,?3
    WHERE COALESCE((SELECT run FROM wasd_publication WHERE id=1),0)=?4
      AND NOT EXISTS (${missingNumber})
      AND (?4>0 OR (NOT EXISTS(SELECT 1 FROM players WHERE site_identity IS NOT NULL)
                    AND NOT EXISTS(SELECT 1 FROM uploads)))
    ON CONFLICT(id) DO UPDATE SET run=excluded.run,origin=excluded.origin,manifest=excluded.manifest
    WHERE excluded.run>wasd_publication.run
    RETURNING run`).bind(release.run,origin,JSON.stringify(release),previous?.run??0).first();
  return result?.run===release.run;
}
