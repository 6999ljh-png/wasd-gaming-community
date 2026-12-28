// Cloudflare Builds can bind a database without holding a reusable D1 API key.
// The gateway authorizes only the exact tested bundle. No SQL is read from HTTP.
export async function migrate(db, plan) {
  if (!plan?.length) throw Error('Missing bundled migration plan');
  const {results:tables} = await db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
  const hasLedger = tables.some(row=>row.name==='d1_migrations');
  if (!hasLedger && tables.some(row=>!/^(?:_cf_|sqlite_)/.test(row.name))) {
    throw Error('Refusing an unrelated database');
  }
  const history = hasLedger
    ? (await db.prepare('SELECT name FROM d1_migrations ORDER BY id').all()).results : [];
  if (history.some((row,index)=>plan[index]?.name !== row.name)) throw Error('D1 history changed');
  if (history.length === plan.length) return 0;
  const statements = [];
  if (!hasLedger) statements.push(db.prepare(
    'CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)'
  ));
  for (const file of plan.slice(history.length)) {
    for (const sql of file.statements) statements.push(db.prepare(sql));
    statements.push(db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').bind(file.name));
  }
  // D1 batches are transactional. A failed statement also rolls back the ledger.
  await db.batch(statements);
  return plan.length - history.length;
}
