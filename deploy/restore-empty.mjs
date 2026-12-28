import { recoveryPlan, unseal } from '../worker/vault.mjs';
import { hasSearch, indexHistory } from '../worker/post-search.mjs';
import { migrate } from '../worker/managed-db.mjs';

// Operator-only disaster recovery utility. Never bundle into the public app.
// Supply an isolated, empty D1 binding as the target. The caller must review
// results in isolation before any manual switch to a recovered database.
export async function restoreEmpty(env,target,key,plan) {
  const tables=await target.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
  if(target===env.DB || tables.results.some(t=>!/^(_cf_|sqlite_)/.test(t.name)))throw Error('Restore requires an empty database');
  const {migrations,inserts,counts}=recoveryPlan(await unseal(env,key,await env.VAULT.get(key,'arrayBuffer')),plan);
  await migrate(target,migrations);
  // A newly allocated database can be discarded on any error. Keep batches
  // small enough for D1 even when a snapshot has thousands of rows.
  for(let i=0;i<inserts.length;i+=50){
    await target.batch(inserts.slice(i,i+50).map(([text,...args])=>target.prepare(text).bind(...args)));
  }
  if(hasSearch(migrations)){
    await indexHistory(target,true,migrations);
    if((await target.prepare('SELECT count(*) AS n FROM post_search').first()).n!==counts.posts)throw Error('Search index incomplete');
  }
  for(const [name,count] of Object.entries(counts)){
    const actual=await target.prepare('SELECT count(*) AS n FROM "'+name+'"').first();
    if(count!==actual.n)throw Error('Restored row count mismatch');
  }
  if((await target.prepare('PRAGMA foreign_key_check').all()).results.length)throw Error('Restored references are incomplete');
  return {tables:Object.keys(counts).length,rows:inserts.length};
}
