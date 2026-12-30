// The owner can disappear, but an old link must never resolve to a different player.
// Resolve collisions within the signup transaction, including concurrent signups.
// Running out of candidates fails the NOT NULL constraint and rolls back the account.
export function claimNumber(db,uid,candidates=Array.from(crypto.getRandomValues(new Uint32Array(16)),
  v=>String(10000000+v%90000000))) {
  return db.prepare(`INSERT INTO wasd_numbers (player,number)
    SELECT p.id, (SELECT c.value FROM json_each(?) c
      WHERE NOT EXISTS (SELECT 1 FROM wasd_numbers n WHERE n.number=c.value) LIMIT 1)
    FROM players p WHERE p.id=? AND NOT EXISTS (SELECT 1 FROM wasd_numbers n WHERE n.player=p.id)`)
    .bind(JSON.stringify(candidates),uid);
}

export const missingNumber='SELECT 1 FROM players p WHERE NOT EXISTS (SELECT 1 FROM wasd_numbers n WHERE n.player=p.id)';

// Each batch fills only gaps. Retry collisions without reading any account data out of D1.
export async function backfillNumbers(db) {
  for(let attempt=0;attempt<8;attempt++){
    const [,missing]=await db.batch([
      db.prepare(`INSERT OR IGNORE INTO wasd_numbers(number,player)
        SELECT CAST(10000000+abs(random()%90000000) AS TEXT),p.id FROM players p
        WHERE NOT EXISTS (SELECT 1 FROM wasd_numbers n WHERE n.player=p.id)`),
      db.prepare(missingNumber+' LIMIT 1')
    ]);
    if(!missing.results.length)return;
  }
  throw Error('incomplete WASD numbers');
}
