import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const project = 'wasd-1096243462';
const dbName = project + '-data';
const bucket = project + '-media';
const cfg = 'dist/wrangler.json';
const bin = resolve('deploy/node_modules/wrangler/bin/wrangler.js');
const sha = text => createHash('sha256').update(text).digest('hex');

export function workerConfig({slot, uuid, commit, backend, storage, count}) {
  return {
    name:project + '-' + slot, main:'bundle/api.mjs', base_dir:'bundle', compatibility_date:'2026-06-01',
    workers_dev:true, preview_urls:false, no_bundle:true, send_metrics:false,
    d1_databases:[{binding:'DB',database_name:dbName,database_id:uuid,migrations_dir:'d1-history'}],
    r2_buckets:[{binding:'BUCKET',bucket_name:bucket}],
    vars:{WASD_PROJECT:project,WASD_COMMIT:commit,WASD_CONTRACT:backend,
      WASD_STORAGE:storage,WASD_MIGRATIONS:String(count)},
  };
}

export async function wrangler(args, auth={}) {
  const {PATH, HOME, TMPDIR} = process.env;
  const env = {PATH, HOME, TMPDIR, CI:'true', WRANGLER_SEND_METRICS:'false',
    WRANGLER_LOG_PATH:resolve('.wrangler/logs') + '/', ...auth};
  await new Promise((done,fail)=>{
    const child = spawn(process.execPath,[bin,...args,'--config',cfg],{
      env,stdio:['ignore','inherit','inherit'],
    });
    child.on('error',fail);
    child.on('exit',code => code === 0 ? done() : fail(Error('Wrangler ' + args[0] + ' failed (' + code + ')')));
  });
}

// Only the deploy step receives these two secrets. Wrangler never receives a
// GitHub token or OIDC credentials, and wrangler.json contains no secrets.
function client(auth) {
  const root = 'https://api.cloudflare.com/client/v4/accounts/' + auth.CLOUDFLARE_ACCOUNT_ID;
  return async (path, data, missingCode) => {
    const response = await fetch(root + path,{
      method:data ? 'POST' : 'GET', redirect:'error', signal:AbortSignal.timeout(30000),
      headers:{Authorization:'Bearer ' + auth.CLOUDFLARE_API_TOKEN,'Content-Type':'application/json'},
      body:data ? JSON.stringify(data) : undefined,
    });
    const result = await response.json();
    const code = result.errors?.[0]?.code;
    if (missingCode && (code === missingCode || (missingCode === 10007 && code === 10090))) return null;
    if (!response.ok || !result.success) {
      throw Error('Cloudflare ' + path + ' HTTP ' + response.status + ', error ' + (code ?? 'unknown'));
    }
    return result.result;
  };
}

export function productionCredentials(env) {
  const {CLOUDFLARE_ACCOUNT_ID:id,CLOUDFLARE_API_TOKEN:token} = env;
  if (!id && !token) return null;
  if (!/^[0-9a-f]{32}$/i.test(id) || !token) {
    throw Error('Configure both CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in Actions secrets.');
  }
  return {CLOUDFLARE_ACCOUNT_ID:id,CLOUDFLARE_API_TOKEN:token};
}

// Each release prepares the inactive slot. D1 and R2 are shared across slots.
// If a bound resource ever disappears, do not replace it with an empty one.
export async function resources(auth, active, api=client(auth)) {
  const {subdomain} = await api('/workers/subdomain');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(subdomain || '')) throw Error('Enable workers.dev on this account first.');
  const origin = slot => 'https://' + project + '-' + slot + '.' + subdomain + '.workers.dev';
  if (active && ![origin('a'),origin('b')].includes(active.origin)) throw Error('Active account or workers.dev domain changed');
  const slot = active?.origin === origin('a') ? 'b' : 'a';
  const existing = await api('/workers/scripts/' + project + '-' + slot + '/settings',null,10007);
  if (existing && !existing.bindings?.some(b => b.name === 'WASD_PROJECT' && b.text === project)) {
    throw Error('Refusing to overwrite an unrelated Worker');
  }
  let db = await api('/d1/database/' + dbName,null,7404);
  const media = await api('/r2/buckets/' + bucket,null,10006);
  if (active && (!db || !media)) throw Error('A linked database or bucket is missing');
  if (!db) db = await api('/d1/database',{name:dbName});
  if (!media) await api('/r2/buckets',{name:bucket});
  if (!db?.uuid || db.name !== dbName) throw Error('D1 resource mismatch');
  const storage = sha([auth.CLOUDFLARE_ACCOUNT_ID,db.uuid,bucket].join('/'));
  if (active && storage !== active.storage) throw Error('D1 or R2 identity changed');
  return {slot,uuid:db.uuid,target:{origin:origin(slot),storage}};
}

// Bind every migration filename to its original bytes. D1 can have applied
// new files even when a subsequent Worker upload failed before cutover.
export const migrationName = file => file.name.slice(0,-4) + '_' + file.hash + '.sql';

export async function checkD1History(api, uuid, files) {
  const query = async sql => {
    const result = await api('/d1/database/' + uuid + '/query',{sql});
    if (!result?.[0]?.success || !Array.isArray(result[0].results)) throw Error('Cannot verify D1 migration history');
    return result[0].results;
  };
  const tables = await query("SELECT name FROM sqlite_master WHERE type='table'");
  if (!tables.some(row => row.name === 'd1_migrations')) {
    if (tables.some(row => !/^(?:_cf_|sqlite_)/.test(row.name))) throw Error('Refusing to adopt an unrelated D1 database');
    return;
  }
  const applied = await query('SELECT name FROM d1_migrations ORDER BY id');
  if (applied.some((row,i)=>!files[i] || row.name !== migrationName(files[i]))) {
    throw Error('D1 history differs from this commit. Restore applied migrations before retrying.');
  }
}

export async function provision({auth,previous,commit,backend,schema,files}, operations={}) {
  const {slot,uuid,target} = await resources(auth,previous,operations.api);
  await checkD1History(operations.api ?? client(auth),uuid,files);
  const config = workerConfig({slot,uuid,commit,backend,storage:target.storage,count:schema.count});
  await (operations.configure ?? saveConfig)(config,files);
  const run = operations.cli ?? wrangler;
  await run(['d1','migrations','apply','DB','--remote'],auth);
  await run(['deploy','--no-bundle'],auth);
  await (operations.ready ?? ready)(target,commit,backend);
  return target;
}

export async function saveConfig(config,files) {
  await mkdir('dist/d1-history',{recursive:true});
  await mkdir('dist/bundle',{recursive:true});
  await copyFile('dist/api.mjs','dist/bundle/api.mjs');
  for (const file of files) await writeFile('dist/d1-history/' + migrationName(file),file.sql);
  await writeFile(cfg,JSON.stringify(config,null,2));
}

// Only retry the read-only availability check while workers.dev propagates.
// A failed migration or deployment is never retried as part of this loop.
async function ready(target,commit,backend) {
  for (let attempt=0; attempt<12; attempt++) {
    try {
      const r = await fetch(target.origin + '/_wasd/ready?commit=' + commit,{
        redirect:'error',signal:AbortSignal.timeout(10000),
      });
      if (r.ok) {
        const state = await r.json();
        if (state.commit === commit && state.backend === backend && state.storage === target.storage) return;
      }
    } catch { /* workers.dev DNS can take time to propagate */ }
    if (attempt < 11) await new Promise(done=>setTimeout(done,5000));
  }
  throw Error('The new API slot did not confirm its revision and storage. The active slot was not switched.');
}
