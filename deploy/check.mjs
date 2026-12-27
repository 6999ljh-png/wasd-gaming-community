import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { generateKeyPair, exportJWK } from 'jose';
import { build } from 'esbuild';
import { activate } from '../worker/publication.mjs';
import { site } from '../worker/release-format.mjs';
import { migrations, validate } from './migrations.mjs';
import { migrationName, saveConfig, workerConfig, wrangler } from './cloudflare.mjs';

const commit = process.env.GITHUB_SHA || '0'.repeat(40);
const files = await migrations();
const {backend,schema} = JSON.parse(await readFile('dist/frontend.json','utf8'));
assert.deepEqual(validate(files),schema);
const storage = '1'.repeat(64);
const config = workerConfig({slot:'a',uuid:'00000000-0000-4000-8000-000000000001',commit,
  backend,storage,count:schema.count});
await saveConfig(config,files);
const state = await mkdtemp(join(tmpdir(),'wasd-d1-'));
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

// Simulate two separate accounts using an ephemeral signing key. This test
// adapter is built in memory and is never uploaded as a release artifact.
const pair = await generateKeyPair('ES256',{extractable:true});
const testKey = await exportJWK(pair.publicKey);
const adapter = await build({
  stdin:{contents:"import {cloudFetch} from './worker/cloud.mjs';" +
    "export default {fetch:(r,e,c)=>cloudFetch(r,e,c," + JSON.stringify(testKey) + ")};",
    resolveDir:process.cwd(),loader:'js'},
  bundle:true,write:false,platform:'browser',format:'esm',target:'es2022',
});
const service = new Miniflare(convertV4MiniflareOptions({
  modules:true,script:adapter.outputFiles[0].text,compatibilityDate:config.compatibility_date,
  bindings:config.vars,d1Databases:{DB:config.d1_databases[0].database_id},
  resourcePersistencePath:join(state,'v3'),r2Buckets:['BUCKET'],cf:false,
}));
const target = {origin:'https://wasd-1096243462-a.test.workers.dev',storage};
const gateway = new Miniflare(convertV4MiniflareOptions({
  modules:true,scriptPath:'dist/server/index.js',compatibilityDate:config.compatibility_date,
  bindings:{WASD_GATEWAY_JWK:JSON.stringify(await exportJWK(pair.privateKey))},
  d1Databases:['DB'],r2Buckets:['BUCKET'],cf:false,
  outboundService:async request=>{
    assert.equal(new URL(request.url).origin,target.origin);
    return service.dispatchFetch(request.url,{
      method:request.method,headers:request.headers,body:request.body ? await request.arrayBuffer() : null,
    });
  },
}));
try {
  const db = await gateway.getD1Database('DB');
  for (const file of files) {
    await db.batch(file.sql.split('--> statement-breakpoint').map(sql => db.prepare(sql)));
  }
  const before = await gateway.dispatchFetch(site + '/version.json');
  assert.equal((await before.json()).source,'sites');
  assert.equal(await activate(db,null,{run:1,commit,target,backend,schema,hashes:{}}),true);
  const connected = await gateway.dispatchFetch(site + '/api/1/health');
  assert.equal(connected.status,200,'Signed API probe HTTP '+connected.status);
  const login = await gateway.dispatchFetch(site + '/api/1/session/signup',{
    method:'POST',headers:{Origin:site,'Content-Type':'application/json'},
    body:JSON.stringify({email:'local_profile',password:crypto.randomUUID(),name:'本地验证'}),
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
  console.log('Verified two Workers with separate D1 databases, a signed API call and a persistent session.');
} finally {
  await gateway.dispose();
  await service.dispose();
}
