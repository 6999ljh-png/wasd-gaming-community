import { bytes, first, hash, hex, id, rows, stmt } from './db.mjs';

// Restore durable records parent-first. Never revive a login, recovery grant,
// match, expiring presence signal, or the routing decision for the live site.
const durable=[
  'guard_binding','players','wasd_numbers','feed_settings','player_progress','account_links','google_auth_config','google_links','passkeys','factors','recovery_codes',
  'security_events','friends','story_options','story_contacts','friend_requests','blocks','follows','library','duo_ranks','game_wishes','post_drafts','posts','messages','poll_votes','rallies','rally_seats','comments','comment_likes','votes',
  'news_topics','news_votes','news_replies','reactions','bookmarks','events','participants','notices','uploads','draft_images','image_cleanup',
  'moderation_owners','reports','moderation_actions','restrictions','restriction_appeals','content_checks','content_uses'
];
const skipped=new Set([
  'story_push_devices','story_push_jobs','story_push_counts','private_stories','story_grants','story_reply_links','story_reads','news_cache','community_counts','feed_signals','feed_hidden','duo_samples','duo_nights','duo_push_key','match_pauses','squads','squad_members','squad_messages','squad_removed','squad_invites',
  'post_search','post_search_idx','post_search_data','post_search_content','post_search_docsize','post_search_config',
  'wasd_publication','d1_migrations','sessions','auth_requests','auth_tickets','google_proofs','passkey_requests',
  'account_confirmations','factor_approvals','factor_setups','second_requests','known_browsers','appeal_access',
  'moderation_sessions','limits','seats','closed_seats','room_messages','duo_invites','recent_teammates','service_incidents'
]);
const prefix='wasd-v1/',ttl=7*86400;
const valid=key=>typeof key==='string'&&/^wasd-v1\/\d{13}-[a-f0-9-]{36}$/.test(key);
const maxBytes=6*1024*1024,maxRows=20000;
export const vaultReady=env=>!!env.VAULT&&!!env.RECOVERY&&/^[0-9a-f]{64}$/.test(env.WASD_ARCHIVE_KEY||'');
const ensure=(ok,label='archive_invalid')=>{if(!ok)throw Error(label);};
// Prevent an accidental key change when swapping Workers. The first
// promotion pins the binding. On later promotions check it before any write.
const fingerprint=env=>hash('wasd:v1:guard:'+env.WASD_TOTP_KEY+':'+env.WASD_ARCHIVE_KEY);
export async function checkBinding(env,initialize=false) {
  const db=env.DB;
  ensure(env.WASD_TOTP_KEY!==env.WASD_ARCHIVE_KEY,'guard_binding');
  if(!initialize&&!await first(db,"SELECT 1 FROM sqlite_master WHERE name='guard_binding' AND type='table'"))return;
  const expected=await fingerprint(env);
  if(initialize)await stmt(db,'INSERT OR IGNORE INTO guard_binding(id,fingerprint) VALUES(1,?)',expected).run();
  const row=await first(db,'SELECT fingerprint FROM guard_binding WHERE id=1');
  ensure(!row||row.fingerprint===expected,'guard_binding');
}
const quoted=name=>{
  ensure(/^[A-Za-z_][A-Za-z_0-9]*$/.test(name));
  return '"'+name+'"';
};
// Deployment logs receive a fixed phase code, never a raw D1 or KV error.
function failed(phase){throw Error('archive_'+phase);}
async function collect(db) {
  // D1 exposes internal names in sqlite_schema but restricts their column
  // metadata. Filter *before* evaluating the table-valued PRAGMA.
  const schema=await rows(db,`SELECT s.name AS t,c.name AS col FROM sqlite_schema s JOIN pragma_table_info(s.name) c
    WHERE s.type='table' AND substr(s.name,1,4)<>'_cf_' AND substr(s.name,1,7)<>'sqlite_'
    ORDER BY s.name,c.cid`).catch(()=>failed('schema'));
  const names=[...new Set(schema.map(r=>r.t))].filter(name=>!skipped.has(name)&&!/^(_cf_|sqlite_)/.test(name));
  const tables=durable.filter(t=>names.includes(t));
  ensure(tables.includes('players')&&tables.length===names.length,'archive_scope');
  // Bound peak Worker memory and refuse partial or truncated backups. The
  // per-column estimate is intentionally conservative for this small site.
  const checks=tables.map(t=>{
    const size=schema.filter(r=>r.t===t).map(r=>'coalesce(length(cast('+quoted(r.col)+' AS blob)),0)+12').join('+');
    return 'SELECT count(*) AS n,coalesce(sum('+size+'),0) AS b FROM '+quoted(t);
  });
  // Keep each compound SELECT within D1's five-term limit. Sum across
  // all groups before reading any records so the capacity cap is global.
  const groups=[];
  for(let i=0;i<checks.length;i+=5){
    groups.push(stmt(db,'SELECT sum(n) AS n,sum(b) AS b FROM ('+checks.slice(i,i+5).join(' UNION ALL ')+')'));
  }
  const measurements=await db.batch(groups).catch(()=>failed('measure'));
  const totals=measurements.reduce(({n,b},{results:[r]})=>({n:n+r.n,b:b+r.b}),{n:0,b:0});
  ensure(totals.n<=maxRows&&totals.b<=maxBytes,'archive_capacity');
  // One D1 transaction for the ledger and every table in this snapshot.
  const [history,...data]=await db.batch([
    stmt(db,'SELECT name FROM d1_migrations ORDER BY id'),
    ...tables.map(t=>stmt(db,'SELECT * FROM '+quoted(t)))
  ]).catch(()=>failed('read'));
  return {estimate:totals.b,history:history.results.map(r=>r.name),tables:Object.fromEntries(tables.map((t,i)=>[t,data[i].results]))};
}

const cipher=(nonce,key)=>({name:'AES-GCM',iv:nonce,additionalData:bytes(key)});
async function secret(env) {
  ensure(/^[0-9a-f]{64}$/.test(env.WASD_ARCHIVE_KEY||''),'archive_configuration');
  return crypto.subtle.importKey('raw',Uint8Array.from(env.WASD_ARCHIVE_KEY.match(/../g),n=>parseInt(n,16)),
    'AES-GCM',false,['encrypt','decrypt']);
}
const transform=async(buffer,stream)=>new Response(new Blob([buffer]).stream().pipeThrough(stream)).arrayBuffer();

export async function sealSnapshot(env,source,revision) {
  const snapshot={format:1,created:Date.now(),source,revision,...await collect(env.DB)};
  const key=prefix+snapshot.created+'-'+id();
  const json=bytes(JSON.stringify(snapshot));
  ensure(json.length<=maxBytes,'archive_capacity');
  const compressed=await transform(json,new CompressionStream('gzip'));
  const nonce=crypto.getRandomValues(new Uint8Array(12));
  const sealed=await crypto.subtle.encrypt(cipher(nonce,key),await secret(env),compressed);
  const data=new Uint8Array(nonce.length+sealed.byteLength);
  data.set(nonce);data.set(new Uint8Array(sealed),nonce.length);
  return {key,data,created:snapshot.created,usage:Math.ceil(Math.max(json.length,snapshot.estimate)*100/maxBytes)};
}

export async function unseal(env,key,value) {
  ensure(valid(key)&&value&&value.byteLength>28&&value.byteLength<maxBytes+65536);
  const data=new Uint8Array(value);
  const compressed=await crypto.subtle.decrypt(cipher(data.subarray(0,12),key),await secret(env),data.subarray(12));
  const raw=await transform(compressed,new DecompressionStream('gzip'));
  ensure(raw.byteLength<=maxBytes);
  const result=JSON.parse(new TextDecoder().decode(raw));
  ensure(result.format===1&&key.startsWith(prefix+result.created+'-'));
  const binding=result.tables?.guard_binding?.[0];
  if(binding)ensure(binding.fingerprint===await fingerprint(env),'guard_binding');
  return result;
}

// Only the trusted, bundled migration history supplies SQL. Archive fields
// become bound values, not statements or expressions.
export function recoveryPlan(snapshot,plan) {
  const {history,tables}=snapshot;
  ensure(history.length&&history.every((h,i)=>plan[i]?.name===h),'archive_history');
  const migrations=plan.slice(0,history.length);
  const names=durable.filter(t=>Object.hasOwn(tables,t));
  ensure(names.includes('players')&&Object.keys(tables).length===names.length);
  const inserts=[];
  for(const t of names) {
    const values=tables[t];
    if(!values.length)continue;
    const cols=Object.keys(values[0]);
    const text=`INSERT INTO ${quoted(t)}(${cols.map(quoted).join(',')}) VALUES(${cols.map(()=>'?').join(',')})`;
    for(const row of values)inserts.push([text,...cols.map(k=>row[k])]);
  }
  return {migrations,inserts,counts:Object.fromEntries(names.map(t=>[t,tables[t].length]))};
}

export async function archive(env,source,revision) {
  ensure(vaultReady(env),'archive_configuration');
  const {key,data,created,usage}=await sealSnapshot(env,source,revision);
  // A private, isolated SQLite instance rehearses the exact encrypted bytes.
  // No backup body or decryption method is exposed over HTTP.
  const checked=await env.RECOVERY.getByName('restore-check').verify(key,data.buffer).catch(()=>failed('rehearsal'));
  ensure(checked.ok,'archive_check');
  const metadata={created,source,size:data.byteLength,tables:checked.tables,rows:checked.rows,
    revision,checked:true,usage:Math.max(usage,Math.ceil(100*checked.rows/maxRows)),digest:hex(await crypto.subtle.digest('SHA-256',data))};
  await env.VAULT.put(key,data,{expirationTtl:ttl,metadata}).catch(()=>failed('storage'));
  return metadata;
}
export async function latestArchive(env) {
  if(!vaultReady(env))return null;
  const list=await env.VAULT.list({prefix,limit:1000});
  if(!list.list_complete)return null;
  const entry=list.keys.filter(item=>valid(item.name)&&item.metadata?.checked).sort((a,b)=>b.metadata.created-a.metadata.created)[0];
  if(!entry)return null;
  const {created,size,source,rows,tables,usage}=entry.metadata;
  return {key:entry.name,created,size,source,rows,tables,usage,expires:created+ttl*1000};
}
export async function recheck(env) {
  const last=await latestArchive(env);
  ensure(last,'archive_missing');
  const bytes=await env.VAULT.get(last.key,'arrayBuffer');
  ensure(bytes,'archive_missing');
  const result=await env.RECOVERY.getByName('restore-check').verify(last.key,bytes);
  ensure(result.ok&&result.tables===last.tables&&result.rows===last.rows,'archive_check');
  return {verified:true,created:last.created};
}
