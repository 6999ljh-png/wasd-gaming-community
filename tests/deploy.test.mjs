import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { generateKeyPair, SignJWT, exportJWK } from 'jose';
import { frontend } from '../worker/frontend.mjs';
import { deploy } from '../worker/releases.mjs';
import { currentPublication } from '../worker/publication.mjs';
import { bindings } from './site-db.mjs';
import { cloudFetch } from '../worker/cloud.mjs';
import { nextTarget } from '../worker/production.mjs';
import { migrations, validate } from '../deploy/migrations.mjs';
import { migrationName } from '../deploy/cloudflare.mjs';
import { audience, endpoint, repository, site } from '../worker/release-format.mjs';

const {privateKey, publicKey} = await generateKeyPair('RS256');
const hash = value => createHash('sha256').update(value).digest('hex');
const encode = s => Buffer.from(s).toString('base64');
const backend = hash('running API');
const commit = 'a'.repeat(40);

function build(label) {
  const chunk = '/assets/main-' + label + '.js';
  return {backend, schema:{count:2,hash:hash('schema')}, files:{
    '/index.html':encode('<script type="module" src="' + chunk + '"></script>' + label),
    '/offline.html':encode('Offline'), [chunk]:encode(label), '/art/cover.webp':encode('image-' + label),
  }};
}
const embedded = build('initial');
embedded.hashes = Object.fromEntries(Object.entries(embedded.files).map(([k,v]) => [k, hash(Buffer.from(v,'base64'))]));

function bucket() {
  const objects = new Map();
  const {DB} = bindings();
  let serial = 0;
  return {
    DB,
    async get(key) { return objects.get(key) ?? null; },
    async head(key) { return objects.get(key) ?? null; },
    async put(key, body, {onlyIf, customMetadata}) {
      const current = objects.get(key);
      if (onlyIf instanceof Headers) {
        assert.equal(onlyIf.get('if-none-match'), '*');
        if (current) return null;
      } else if (current?.etag !== onlyIf.etagMatches) return null;
      const obj = {etag:String(++serial), body, customMetadata, json:async () => JSON.parse(body)};
      objects.set(key,obj);
      return obj;
    },
  };
}

async function publish(store, data, overrides={}, send=data) {
  const digest = hash(JSON.stringify(data));
  const now = Math.floor(Date.now()/1000);
  const token = await new SignJWT({
    repository, repository_id:'1096243462', repository_owner_id:'243164141',
    sha:commit, workflow_sha:commit, run_number:'7', environment:'production',
    ref:'refs/heads/main', runner_environment:'github-hosted', event_name:'push',
    workflow_ref:repository + '/.github/workflows/deploy.yml@refs/heads/main',
    iss:'https://token.actions.githubusercontent.com', aud:audience(digest),
    iat:now, nbf:now-1, exp:now+180, ...overrides,
  }).setProtectedHeader({alg:'RS256'}).sign(privateKey);
  const request = new Request(site + endpoint, {method:'POST', body:JSON.stringify(send),
    headers:{'Authorization':'Bearer ' + token, 'X-WASD-SHA256':digest}});
  return deploy(request,{BUCKET:store,DB:store.DB,...store.gateway},embedded,publicKey,store.send);
}
const read = async (store, path, head=false) => frontend(path,head,store,embedded,await currentPublication(store.DB));

test('only the named main workflow can deliver its own intact build', async () => {
  const store = bucket();
  const packet = build('one');
  const unsigned = new Request(site + endpoint, {method:'POST'});
  assert.equal((await deploy(unsigned,store,embedded)).status,401);
  for (const change of [
    {repository_id:'2'}, {repository_owner_id:'1'}, {repository:'x/y'}, {ref:'refs/heads/test'},
    {workflow_ref:'another.yml'}, {event_name:'pull_request'}, {environment:'qa'},
    {workflow_sha:'f'.repeat(40)}, {runner_environment:'self-hosted'}, {exp:100},
    {aud:'other-site'}, {iss:'https://example.org'},
  ]) {
    assert.equal((await publish(store,packet,change)).status,403,JSON.stringify(change));
  }
  assert.equal((await publish(store,packet,{},build('different'))).status,400);
  assert.equal(await currentPublication(store.DB),null);
});

test('backend drift, malformed releases and reserved paths cannot replace the working site', async () => {
  const store = bucket();
  assert.equal((await publish(store,{...build('one'),backend:hash('new migration')})).status,409);
  for (const path of ['/api/1/health.js','/media/one.png','/../foo.js','/version.json','/worker.mjs']) {
    const packet = build('bad');
    packet.files[path] = encode('x');
    assert.equal((await publish(store,packet)).status,400,path);
  }
  const packet = build('bad');
  delete packet.files['/assets/main-bad.js'];
  assert.equal((await publish(store,packet)).status,400);
  assert.equal((await (await read(store,'/version.json')).json()).source,'sites');
  assert.match(await (await read(store,'/')).text(),/initial/);
});

test('activate once, retain prior chunks, handle retries and refuse stale jobs', async () => {
  const store = bucket();
  assert.equal((await publish(store,build('one'))).status,200);
  assert.equal((await publish(store,build('one'))).status,200);
  assert.equal((await publish(store,build('older'),{run_number:'6'})).status,409);
  assert.equal((await publish(store,build('other'))).status,409);
  const next = {run_number:'8',event_name:'workflow_dispatch',sha:'b'.repeat(40),workflow_sha:'b'.repeat(40)};
  assert.equal((await publish(store,build('two'),next)).status,200);
  const version = await (await read(store,'/version.json')).json();
  assert.equal(version.commit,next.sha);
  assert.equal(version.run,8);
  assert.equal(version.digest,hash(JSON.stringify(build('two'))));
  const home = await read(store,'/');
  assert.equal(home.headers.get('X-WASD-Commit'),next.sha);
  assert.match(home.headers.get('Content-Security-Policy'),/script-src 'self'/);
  assert.match(await home.text(),/main-two/);
  assert.equal(await (await read(store,'/index.html',true)).text(),'');
  assert.equal(await (await read(store,'/offline.html')).text(),'Offline');
  assert.equal(await (await read(store,'/art/cover.webp')).text(),'image-two');
  for (const label of ['initial','one','two']) {
    const response = await read(store,'/assets/main-' + label + '.js');
    assert.match(response.headers.get('cache-control'),/immutable/);
    assert.equal(await response.text(),label);
  }
  assert.equal((await read(store,'/missing.txt')).status,404);
});

test('a failed upload or conditional write keeps the current manifest and site intact', async () => {
  const store = bucket();
  await publish(store,build('good'));
  const put = store.put.bind(store);
  for (const problem of ['partial','concurrent']) {
    store.put = async (key,...args) => {
      if (problem === 'partial' && key.includes('/chunks/')) throw Error('R2 unavailable');
      if (problem === 'concurrent') store.DB.db.exec('UPDATE wasd_publication SET run=8');
      return put(key,...args);
    };
    const attempt = await publish(store,build('next'),{run_number:'8'});
    assert.equal(attempt.status,problem === 'partial' ? 503 : 409);
    assert.match(await (await read(store,'/')).text(),/main-good/);
  }
  store.get = async () => { throw Error('R2 read error'); };
  assert.equal((await read(store,'/')).status,503);
});

test('an authenticated push switches frontend and API together only after a signed health probe',async()=>{
  const pair = await generateKeyPair('ES256',{extractable:true});
  const publicKey = await exportJWK(pair.publicKey);
  const store = bucket();
  const service = {...bindings(),WASD_COMMIT:commit};
  store.gateway = {WASD_GATEWAY_JWK:JSON.stringify(await exportJWK(pair.privateKey))};
  const a = {origin:'https://wasd-1096243462-a.demo.workers.dev',storage:hash('one account')};
  const b = {...a,origin:a.origin.replace('-a.', '-b.')};
  const first = {...build('one'),backend:hash('api-one'),target:a};
  const second = {...build('two'),backend:hash('api-two'),target:b};
  store.send = req=>cloudFetch(req,service,{},publicKey);
  assert.equal((await publish(store,first)).status,200);
  const early = await (await read(store,'/version.json')).json();
  assert.deepEqual(early.target,a);
  assert.equal(early.backend,first.backend);
  const next = {run_number:'8',sha:'b'.repeat(40),workflow_sha:'b'.repeat(40)};
  assert.equal((await publish(store,second,next)).status,503);
  assert.equal((await publish(store,{...second,target:a},next)).status,409);
  assert.equal((await publish(store,{...second,target:{...b,storage:hash('other')}},next)).status,409);
  assert.equal((await publish(store,build('two'),next)).status,409);
  assert.match(await (await read(store,'/')).text(),/main-one/);
  assert.deepEqual((await currentPublication(store.DB)).target,a);
  service.WASD_COMMIT = next.sha;
  assert.equal((await publish(store,second,next)).status,200);
  assert.deepEqual((await currentPublication(store.DB)).target,b);
  assert.match(await (await read(store,'/')).text(),/main-two/);
});

test('only a matching release prepares the inactive production D1 before serving traffic',async()=>{
  const pair=await generateKeyPair('ES256',{extractable:true});
  const pub=await exportJWK(pair.publicKey);
  const store=bucket();
  store.gateway={WASD_GATEWAY_JWK:JSON.stringify(await exportJWK(pair.privateKey))};
  const target=nextTarget(null);
  const sql=await migrations();
  const plan=sql.map(f=>({name:migrationName(f),statements:f.sql.split('--> statement-breakpoint')}));
  const packet={...build('cloud'),target,api:hash('worker'),schema:validate(sql)};
  const {DB}=bindings({empty:true});
  const service={DB,WASD_COMMIT:commit,WASD_STORAGE:target.storage,WASD_ORIGIN:target.origin,
    WASD_MEDIA:'sites',WASD_MIGRATIONS:String(plan.length),WASD_API:packet.api,
    WASD_SCHEMA:packet.schema.hash,WASD_CONTRACT:packet.backend};
  const calls=[];
  store.send=req=>{calls.push(new URL(req.url).pathname);return cloudFetch(req,service,{},pub,plan)};
  assert.equal((await publish(store,{...packet,api:hash('different')})).status,503);
  assert.equal(await currentPublication(store.DB),null);
  assert.equal((await DB.prepare("SELECT name FROM sqlite_master WHERE name='players'").first()),null);
  assert.equal((await publish(store,packet)).status,200);
  assert.deepEqual(calls,['/_wasd/prepare','/_wasd/prepare','/api/1/health']);
  assert.deepEqual((await currentPublication(store.DB)).target,target);
  assert.deepEqual((await DB.prepare('SELECT name FROM d1_migrations ORDER BY id').all()).results.map(r=>r.name),plan.map(p=>p.name));
  assert.equal((await publish(store,packet)).status,200);
  assert.equal(calls.length,3);
});
