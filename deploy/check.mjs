import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { generateKeyPair, exportJWK } from 'jose';
import { build } from 'esbuild';
import { activate } from '../worker/publication.mjs';
import { site } from '../worker/release-format.mjs';
import { nextTarget } from '../worker/production.mjs';
import { relay } from '../worker/bridge.mjs';
import { migrations, validate } from './migrations.mjs';
import { migrationName, saveConfig, workerConfig, wrangler } from './cloudflare.mjs';

const commit = process.env.GITHUB_SHA || '0'.repeat(40);
const files = await migrations();
const {backend,schema,api} = JSON.parse(await readFile('dist/frontend.json','utf8'));
assert.deepEqual(validate(files),schema);
const storage = '1'.repeat(64);
const config = workerConfig({slot:'a',uuid:'00000000-0000-4000-8000-000000000001',commit,
  backend,storage,count:schema.count});
await saveConfig(config,files);
const state = await mkdtemp(join(tmpdir(),'wasd-d1-'));
if (!process.argv.includes('--gateway-only')) {
  const local = ['d1','migrations','apply','DB','--local','--persist-to',state];
  await wrangler(local);
  await wrangler(local); // replay must not apply a file twice
  await wrangler(['deploy','--no-bundle','--dry-run','--outdir',join(state,'out')]);

  const mf = new Miniflare(convertV4MiniflareOptions({
    modules:true,scriptPath:'dist/api.mjs',compatibilityDate:config.compatibility_date,
    bindings:config.vars,d1Databases:{DB:config.d1_databases[0].database_id},resourcePersistencePath:join(state,'v3'),
    r2Buckets:['BUCKET'], cf:false,
  }));
  try {
    const db = await mf.getD1Database('DB');
    const rows = await db.prepare('SELECT name FROM d1_migrations ORDER BY id').all();
    assert.deepEqual(rows.results.map(r=>r.name),files.map(migrationName));
    const ready = await mf.dispatchFetch('https://wasd.example/_wasd/ready');
    assert.equal(ready.status,200);
    assert.deepEqual(await ready.json(),{commit,backend,storage});
    const unauthenticated = await mf.dispatchFetch('https://wasd.example/api/1/session',{
      headers:{'oai-authenticated-user-id':'not-from-sites'},
    });
    assert.equal(unauthenticated.status,403);
    console.log('Verified the packaged Worker, D1 migrations, R2 and restricted API access locally.');
  } finally { await mf.dispose(); }
}

// Simulate two separate accounts using an ephemeral signing key. This test
// adapter is built in memory and is never uploaded as a release artifact.
const pair = await generateKeyPair('ES256',{extractable:true});
const testKey = await exportJWK(pair.publicKey);
const adapter = await build({
  stdin:{contents:"import {cloudFetch} from './worker/cloud.mjs';" +
    "export default {fetch:(r,e,c)=>cloudFetch(r,e,c," + JSON.stringify(testKey) + ")};",
    resolveDir:process.cwd(),loader:'js'},
  bundle:true,write:false,platform:'browser',format:'esm',target:'es2022',
  define:{__WASD_PLAN:JSON.stringify(files.map(file=>({name:migrationName(file),
    statements:file.sql.split('--> statement-breakpoint').map(statement=>statement.trim())})))},
});
const target = nextTarget(null);
const gatewayKeys = {WASD_GATEWAY_JWK:JSON.stringify(await exportJWK(pair.privateKey))};
const service = new Miniflare(convertV4MiniflareOptions({
  modules:true,script:adapter.outputFiles[0].text,compatibilityDate:config.compatibility_date,
  bindings:{...config.vars,WASD_STORAGE:target.storage,WASD_ORIGIN:target.origin,WASD_MEDIA:'sites',
    WASD_API:api,WASD_SCHEMA:schema.hash},d1Databases:['DB'],cf:false,
  outboundService:async request=>{
    assert.equal(request.url,site+'/api/wasd-objects');
    return gateway.dispatchFetch(request.url,{
      method:request.method,headers:request.headers,body:await request.arrayBuffer(),
    });
  },
}));
const toWorker=async request=>{
  assert.equal(new URL(request.url).origin,target.origin);
  return service.dispatchFetch(request.url,{
    method:request.method,headers:request.headers,body:request.body ? await request.arrayBuffer() : null,
  });
};
const gateway = new Miniflare(convertV4MiniflareOptions({
  modules:true,scriptPath:'dist/server/index.js',compatibilityDate:config.compatibility_date,
  bindings:gatewayKeys,d1Databases:['DB'],r2Buckets:['BUCKET'],cf:false,
  outboundService:toWorker,
}));
try {
  const db = await gateway.getD1Database('DB');
  for (const file of files) {
    await db.batch(file.sql.split('--> statement-breakpoint').map(sql => db.prepare(sql)));
  }
  const before = await gateway.dispatchFetch(site + '/version.json');
  assert.equal((await before.json()).source,'sites');
  const prepare = changes=>relay(new Request(site+'/_wasd/prepare',{
    method:'POST',headers:{Origin:site,'Content-Type':'application/json'},
    body:JSON.stringify({commit,backend,api,schema,storage:target.storage,...changes}),
  }),target,gatewayKeys,toWorker);
  assert.equal((await service.dispatchFetch(target.origin+'/_wasd/prepare',{method:'POST'})).status,403);
  assert.equal((await prepare({api:'wrong'})).status,409);
  assert.equal((await service.dispatchFetch(target.origin+'/_wasd/ready')).status,503);
  assert.equal((await prepare({})).status,204);
  assert.equal((await prepare({})).status,204);
  assert.equal((await service.dispatchFetch(target.origin+'/_wasd/ready')).status,200);
  assert.equal(await activate(db,null,{run:1,commit,target,backend,schema,hashes:{}}),true);
  const connected = await gateway.dispatchFetch(site + '/api/1/health');
  assert.equal(connected.status,200,'Signed API probe HTTP '+connected.status);
  const password=crypto.randomUUID();
  const login = await gateway.dispatchFetch(site + '/api/1/session/signup',{
    method:'POST',headers:{Origin:site,'Content-Type':'application/json'},
    body:JSON.stringify({email:'local_profile',password,name:'本地验证'}),
  });
  assert.equal(login.status,200,'Gateway signup HTTP ' + login.status);
  const {id} = await login.json();
  assert.ok(id);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const session = await gateway.dispatchFetch(site + '/api/1/session',{headers:{cookie}});
  assert.equal(session.headers.get('x-wasd-api-commit'),commit);
  assert.equal((await session.json()).id,id);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM players').first()).n,0);
  const remoteDB = await service.getD1Database('DB');
  assert.equal((await remoteDB.prepare('SELECT id FROM players').first()).id,id);
  const headers = {cookie,Origin:site,'Content-Type':'application/json'};
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  const upload = await gateway.dispatchFetch(site+'/api/1/upload/avatar',{
    method:'POST',headers,body:JSON.stringify({image}),
  });
  assert.equal(upload.status,200,'Signed Sites image upload');
  const {url} = await upload.json();
  const media = await gateway.dispatchFetch(site+url);
  assert.equal(media.status,200);
  assert.equal(Buffer.from(await media.arrayBuffer()).toString('base64'),image.split(',')[1]);
  const removed = await gateway.dispatchFetch(site+'/api/1/account',{
    method:'DELETE',headers,body:JSON.stringify({password,confirm:id}),
  });
  assert.equal(removed.status,200);
  assert.equal((await gateway.dispatchFetch(site+url)).status,404);
  console.log('Verified two Workers, signed D1 preparation, login, Sites R2 upload and account cleanup.');
} finally {
  await gateway.dispose();
  await service.dispose();
}
