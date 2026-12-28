import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
if (!crypto.subtle.timingSafeEqual) crypto.subtle.timingSafeEqual = timingSafeEqual;

// Use the same SQL, batch boundaries and foreign keys as the D1 Worker.
class Statement {
  constructor(db,sql,params=[]) {this.db=db;this.sql=sql;this.params=params;}
  bind(...args) {return new Statement(this.db,this.sql,args);}
  sync() {
    const st=this.db.prepare(this.sql);
    if (st.columns().length) return {results:st.all(...this.params),success:true,meta:{changes:0}};
    return {success:true,results:[],meta:st.run(...this.params)};
  }
  async first() {return this.sync().results[0]??null;}
  async run() {return this.sync();}
  async all() {return this.sync();}
}
export function bindings({empty=false}={}) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  if (!empty) for(const file of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort()){
    for(const sql of readFileSync('drizzle/'+file,'utf8').split('--> statement-breakpoint')) db.exec(sql);
  }
  const store=new Map();
  return {DB:{
    prepare(sql) {return new Statement(db,sql);},
    async batch(batch) {
      db.exec('BEGIN');
      try {const results=batch.map(b=>b.sync());db.exec('COMMIT');return results;}
      catch(e) {db.exec('ROLLBACK');throw e;}
    },
    db,
  }, BUCKET:{
    async put(path,bytes,opts){store.set(path,{body:bytes,httpMetadata:opts.httpMetadata});},
    async get(path){return store.get(path);},
    async delete(path){for(const key of Array.isArray(path)?path:[path])store.delete(key);}
  }};
}
