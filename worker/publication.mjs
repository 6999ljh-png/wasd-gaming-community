// Routing and the player-registration guard share the same native D1 database.
// A fresh external database must never displace an active community.
export async function currentPublication(db) {
  const row = await db.prepare('SELECT manifest FROM wasd_publication WHERE id=1').first();
  return row ? JSON.parse(row.manifest) : null;
}

export async function activate(db, previous, release) {
  const result = await db.prepare(`INSERT INTO wasd_publication (id,run,origin,manifest)
    SELECT 1,?1,?2,?3
    WHERE COALESCE((SELECT run FROM wasd_publication WHERE id=1),0)=?4
      AND (NOT EXISTS(SELECT 1 FROM wasd_publication WHERE origin IS NOT NULL)
           OR ?2 IS NOT NULL)
      AND (?2 IS NULL OR EXISTS(SELECT 1 FROM wasd_publication WHERE origin IS NOT NULL)
        OR (NOT EXISTS(SELECT 1 FROM players) AND NOT EXISTS(SELECT 1 FROM uploads)
        AND NOT EXISTS(SELECT 1 FROM posts) AND NOT EXISTS(SELECT 1 FROM events)))
    ON CONFLICT(id) DO UPDATE SET run=excluded.run,origin=excluded.origin,manifest=excluded.manifest
    WHERE excluded.run>wasd_publication.run
    RETURNING run`).bind(release.run, release.target?.origin ?? null,
      JSON.stringify(release), previous?.run ?? 0).first();
  return result?.run === release.run;
}
