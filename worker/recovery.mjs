import { DurableObject } from 'cloudflare:workers';
import { recoveryPlan, unseal } from './vault.mjs';

import { hasSearch, rebuildFor } from './post-search.mjs';
import { plan } from './plan.mjs';

// Bound only to the inactive/active application Workers. No fetch handler,
// public input, D1 binding writes, persisted rows or plaintext response.
export class RecoveryCheck extends DurableObject {
  async verify(key,data) {
    try {
      const snapshot=await unseal(this.env,key,data);
      const {migrations,inserts,counts}=recoveryPlan(snapshot,plan);
      const storage=this.ctx.storage,sql=storage.sql,discard=new Error('verification_complete');
      const schema=()=>sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='players'").toArray();
      if(schema().length)return {ok:false};
      try {
        storage.transactionSync(()=>{
          for(const file of migrations)for(const ddl of file.statements)sql.exec(ddl);
          for(const [query,...values] of inserts)sql.exec(query,...values);
          if(hasSearch(migrations)){
            sql.exec(rebuildFor(migrations));
            sql.exec('UPDATE posts SET search_ready=1 WHERE search_ready=0');
            if(sql.exec('SELECT count(*) AS n FROM post_search').one().n!==counts.posts)throw Error('search_count');
          }
          for(const [name,n] of Object.entries(counts)){
            if(sql.exec('SELECT count(*) AS n FROM "'+name+'"').one().n!==n)throw Error('row_count');
          }
          if(sql.exec('PRAGMA foreign_key_check').toArray().length)throw Error('foreign_keys');
          // A thrown exception rolls back all DDL and data in this transaction.
          throw discard;
        });
        return {ok:false};
      } catch(error) { if(error!==discard)throw error; }
      if(schema().length)return {ok:false};
      return {ok:true,tables:Object.keys(counts).length,rows:inserts.length};
    } catch {return {ok:false};}
  }
}
