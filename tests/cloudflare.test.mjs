import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkHistory, migrations, schemaOf, validate } from '../deploy/migrations.mjs';
import { checkD1History, migrationName, productionCredentials, provision, resources } from '../deploy/cloudflare.mjs';

const files = await migrations();
const schema = validate(files);
const auth = {CLOUDFLARE_ACCOUNT_ID:'0'.repeat(32),CLOUDFLARE_API_TOKEN:'test-only'};
const params = {auth,files,backend:'b'.repeat(64),commit:'c'.repeat(40),schema};
const database = {uuid:'00000000-0000-4000-8000-000000000001',name:'wasd-1096243462-data'};

function provider() {
  const created = [];
  let db,media;
  const api = async(path,body) => {
    if (path.endsWith('/query')) return [{success:true,results:[]}];
    if (body) created.push(path);
    if (path === '/workers/subdomain') return {subdomain:'test'};
    if (path.startsWith('/workers/scripts/')) return null;
    if (path.startsWith('/d1/database/')) return db;
    if (path.startsWith('/r2/buckets/')) return media;
    if (path === '/d1/database' && body.name===database.name) return db=database;
    if (path === '/r2/buckets' && body.name==='wasd-1096243462-media') return media=body;
    throw Error('Unexpected API endpoint');
  };
  return {api,created};
}

test('schema validator allows additive upgrades and checks the exact published prefix',()=>{
  const added = {name:'9999_new.sql',hash:'test',
    sql:'ALTER TABLE players ADD COLUMN theme TEXT NOT NULL DEFAULT "auto";'};
  const updated = [...files,added];
  assert.deepEqual(validate(updated),schemaOf(updated));
  checkHistory(updated,schema);
  assert.throws(()=>checkHistory(updated.slice(1),schema),/history changed/);
  assert.throws(()=>checkHistory([{...files[0],hash:'modified'},...files.slice(1)],schema),/history changed/);
  for (const sql of [
    'DROP TABLE players;', 'DELETE FROM players;', 'ALTER TABLE players DROP COLUMN bio;',
    'ALTER TABLE players ADD COLUMN color TEXT NOT NULL;',
    'ALTER TABLE players ADD COLUMN created2 TEXT DEFAULT CURRENT_TIMESTAMP;',
    'CREATE TABLE extra(id INTEGER); DROP TABLE players;',
    'CREATE TABLE extra AS SELECT * FROM players;',
    'ALTER TABLE players ADD COLUMN invited TEXT NOT NULL DEFAULT "x" REFERENCES players(id);',
  ]) assert.throws(()=>validate([...files,{...added,sql}]),undefined,sql);
});

test('Cloudflare credentials are opt-in and partial configuration stops before deployment',()=>{
  assert.equal(productionCredentials({}),null);
  assert.deepEqual(productionCredentials(auth),auth);
  assert.throws(()=>productionCredentials({CLOUDFLARE_ACCOUNT_ID:auth.CLOUDFLARE_ACCOUNT_ID}));
  assert.throws(()=>productionCredentials({CLOUDFLARE_API_TOKEN:'test'}));
});

test('first provision creates just one D1 and R2, then alternates inactive slots',async()=>{
  const {api,created} = provider();
  const steps = [];
  const ops = {api,configure:async config=>{
    assert.equal(config.d1_databases[0].database_id,database.uuid);
    assert.equal(config.r2_buckets[0].bucket_name,'wasd-1096243462-media');
    assert.equal(JSON.stringify(config).includes(auth.CLOUDFLARE_API_TOKEN),false);
    steps.push(config.name);
  },cli:async args=>steps.push(args.join(' ')),ready:async target=>steps.push(target.origin)};
  const a = await provision(params,ops);
  assert.deepEqual(steps,['wasd-1096243462-a','d1 migrations apply DB --remote','deploy --no-bundle',a.origin]);
  const b = await provision({...params,previous:a},ops);
  assert.equal(b.origin,'https://wasd-1096243462-b.test.workers.dev');
  assert.equal(a.storage,b.storage);
  const again = await resources(auth,b,api);
  assert.deepEqual(again.target,a);
  assert.deepEqual(created,['/d1/database','/r2/buckets']);
  await assert.rejects(resources(auth,{...b,storage:'different'},api),/identity changed/);
  await assert.rejects(resources(auth,b,provider().api),/missing/);
  await assert.rejects(resources(auth,b,(p,...args)=>p.startsWith('/workers/scripts/') ?
    {bindings:[]} : api(p,...args)),/unrelated/);
});

test('a failed migration prevents Worker deployment and cutover',async()=>{
  const steps = [];
  await assert.rejects(provision(params,{api:provider().api,configure:async()=>{},
    cli:async args=>{ steps.push(args[0]); throw Error('Migration unavailable'); },
    ready:async()=>steps.push('ready'),
  }),/Migration unavailable/);
  assert.deepEqual(steps,['d1']);
});

test('a migration applied before an interrupted publish cannot be rewritten or dropped',async()=>{
  const history = async (_,body) => [{success:true,results:body.sql.includes('sqlite_master') ?
    [{name:'d1_migrations'}] : files.map(file => ({name:migrationName(file)}))}];
  await checkD1History(history,database.uuid,files);
  await assert.rejects(checkD1History(history,database.uuid,files.slice(0,-1)),/history differs/);
  const modified = files.map(f=>({...f,hash:'f'.repeat(64)}));
  await assert.rejects(checkD1History(history,database.uuid,modified),/history differs/);
  const other = async () => [{success:true,results:[{name:'other_data'}]}];
  await assert.rejects(checkD1History(other,database.uuid,files),/unrelated/);
});
