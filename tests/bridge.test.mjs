import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportJWK, generateKeyPair } from 'jose';
import { bindings } from './site-db.mjs';
import { cloudFetch } from '../worker/cloud.mjs';
import { relay, validTarget } from '../worker/bridge.mjs';
import { site } from '../worker/release-format.mjs';
import { activate, currentPublication } from '../worker/publication.mjs';
import api from '../worker/app.mjs';

const pair = await generateKeyPair('ES256', {extractable:true});
const key = await exportJWK(pair.publicKey);
const secrets = {WASD_GATEWAY_JWK:JSON.stringify(await exportJWK(pair.privateKey))};
const target = {origin:'https://wasd-1096243462-a.test.workers.dev',storage:'c'.repeat(64)};
const url = site + '/api/1';
const session = () => new Request(url + '/session');
const signup = () => new Request(url + '/session/signup',{
  method:'POST',headers:{origin:site,'Content-Type':'application/json'},
  body:JSON.stringify({email:'wasd_test',password:crypto.randomUUID(),name:'测试'}),
});
const remote = () => ({...bindings(),WASD_COMMIT:'a'.repeat(40)});

test('gateway preserves only WASD sessions and forwards no Sites credentials or user headers',async()=>{
  const env = remote();
  const send = request => cloudFetch(request,env,{},key);
  const created = await relay(signup(),target,secrets,send);
  assert.equal(created.status,200);
  const {id} = await created.json();
  const cookie = created.headers.get('set-cookie');
  assert.match(cookie,/^__Host-wasd=[a-f0-9]{64};/);
  const req = session();
  req.headers.set('cookie','platform-secret=private; ' + cookie.split(';')[0] + '; something=else');
  req.headers.set('authorization','Bearer unrelated');
  req.headers.set('oai-authenticated-user-id','private');
  req.headers.set('oai-authenticated-user-email','hidden@example.org');
  const response = await relay(req,target,secrets,request=>{
    assert.match(request.headers.get('cookie'),/^__Host-wasd=[0-9a-f]{64}$/);
    assert.equal(request.headers.get('oai-authenticated-user-email'),null);
    assert.equal(request.headers.get('oai-authenticated-user-id'),null);
    assert.notEqual(request.headers.get('authorization'),'Bearer unrelated');
    return send(request);
  });
  assert.equal((await response.json()).id,id);
  assert.equal(response.headers.get('X-WASD-API-Commit'),env.WASD_COMMIT);
});

test('a direct API caller cannot inject identities or change the signed request',async()=>{
  const env = remote(), send = r => cloudFetch(r,env,{},key);
  const r = new Request(target.origin+'/api/1/session',{headers:{'oai-authenticated-user-id':'forged'}});
  assert.equal((await send(r)).status,403);
  const req = session();
  req.headers.set('oai-authenticated-user-id','real-platform-session');
  assert.equal((await (await relay(req.clone(),target,secrets,send)).json()).site,true);
  const switched = await relay(req,target,secrets,outgoing=>send(new Request(
    target.origin + '/api/1/auth/user', {headers:outgoing.headers})));
  assert.equal(switched.status,403);
  const changed = await relay(signup(),target,secrets,outgoing=>send(new Request(
    outgoing.url, {method:'POST',headers:outgoing.headers,body:'{}'})));
  assert.equal(changed.status,403);
  const cross = signup();
  cross.headers.set('origin','https://example.com');
  assert.equal((await relay(cross,target,secrets,send)).status,403);
  for (const origin of ['https://attacker.workers.dev',target.origin+'.com',target.origin+'/api',
    target.origin.replace('https:', 'http:'),target.origin.replace('-a.', '-c.')]) {
    assert.equal(validTarget({...target,origin}),false);
  }
});

test('switching to a new D1 fails if a player has signed up or the release pointer moved',async()=>{
  const {DB} = bindings();
  assert.equal(await currentPublication(DB),null);
  const initial = {run:5};
  assert.equal(await activate(DB,null,initial),true);
  assert.equal(await activate(DB,null,{run:6,target}),false);
  assert.equal((await api.fetch(signup(),{DB})).status,200);
  assert.equal(await activate(DB,initial,{run:7,target}),false);
  assert.deepEqual(await currentPublication(DB),initial);
  assert.equal(DB.db.prepare('SELECT COUNT(*) AS n FROM players').get().n,1);
});

test('a concurrent registration cannot land in the old database after activation',async()=>{
  const {DB} = bindings();
  const release = {run:9,target};
  assert.equal(await activate(DB,null,release),true);
  assert.notEqual((await api.fetch(signup(),{DB})).status,200);
  assert.equal(DB.db.prepare('SELECT COUNT(*) AS n FROM players').get().n,0);
  assert.equal(await activate(DB,release,{run:10}),false);
  assert.deepEqual(await currentPublication(DB),release);
});
