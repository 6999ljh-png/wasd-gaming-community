import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { generateKeyPair, SignJWT } from 'jose';
import { frontend } from '../worker/frontend.mjs';
import { deploy, manifestPath } from '../worker/releases.mjs';
import { audience, endpoint, repository, site } from '../worker/release-format.mjs';

const {privateKey, publicKey} = await generateKeyPair('RS256');
const hash = value => createHash('sha256').update(value).digest('hex');
const encode = s => Buffer.from(s).toString('base64');
const backend = hash('running API');
const commit = 'a'.repeat(40);

function build(label) {
  const chunk = '/assets/main-' + label + '.js';
  return {backend, files:{
    '/index.html':encode('<script type="module" src="' + chunk + '"></script>' + label),
    '/offline.html':encode('Offline'), [chunk]:encode(label), '/art/cover.webp':encode('image-' + label),
  }};
}
const embedded = build('initial');
embedded.hashes = Object.fromEntries(Object.entries(embedded.files).map(([k,v]) => [k, hash(Buffer.from(v,'base64'))]));

function bucket() {
  const objects = new Map();
  let serial = 0;
  return {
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
  return deploy(request,store,embedded,publicKey);
}
const read = (store, path, head=false) => frontend(path,head,store,embedded);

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
  assert.equal(await store.get(manifestPath(backend)),null);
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
      if (key === manifestPath(backend)) return null;
      return put(key,...args);
    };
    const attempt = await publish(store,build('next'),{run_number:'8'});
    assert.equal(attempt.status,problem === 'partial' ? 503 : 409);
    assert.match(await (await read(store,'/')).text(),/main-good/);
  }
  store.get = async () => { throw Error('R2 read error'); };
  assert.match(await (await read(store,'/')).text(),/main-initial/);
  assert.equal((await read(store,'/version.json')).status,503);
});
