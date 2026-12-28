import assert from 'node:assert/strict';
import { test } from 'node:test';
import { route } from '../worker/router.mjs';
import { activate } from '../worker/publication.mjs';
import { site } from '../worker/release-format.mjs';
import { bindings } from './site-db.mjs';

function setup() {
  const {DB}=bindings();
  const seen=[];
  const service=name=>({fetch:async request=>{
    seen.push({name,request});
    return new Response(name,{status:name==='a'?404:200});
  }});
  const env={DB,WASD_ORIGIN:site,A:service('a'),B:service('b')};
  const send=(path,opts)=>route(new Request(site+path,opts),env);
  return {DB,env,send,seen};
}

test('the public Worker exposes only the selected service and two deployment operations',async()=>{
  const {env,DB,send,seen}=setup();
  assert.equal((await route(new Request('https://other.example/'),env)).status,404);
  assert.equal((await send('/')).status,503);
  assert.equal((await send('/_wasd/prepare',{method:'POST'})).status,404);
  assert.equal((await send('/_wasd/activate')).status,404);
  assert.equal((await send('/version.json').then(r=>r.json())).slot,null);
  assert.equal(seen.length,0);
  await send('/_wasd/candidate');
  assert.equal(seen.at(-1).name,'a');
  await activate(DB,null,{slot:'a',run:1},site);
  const headers={authorization:'Bearer test','x-wasd-client':'spoof','cf-connecting-ip':'192.0.2.5','oai-authenticated-user-id':'not-trusted'};
  await send('/api/1/session',{headers});
  const forwarded=seen.at(-1);
  assert.equal(forwarded.name,'a');
  assert.equal(forwarded.request.headers.get('x-wasd-client'),'192.0.2.5');
  assert.equal(forwarded.request.headers.get('authorization'),null);
  assert.equal(forwarded.request.headers.get('oai-authenticated-user-id'),null);
  await send('/_wasd/activate',{method:'POST',headers});
  assert.equal(seen.at(-1).name,'b');
  assert.equal(seen.at(-1).request.headers.get('authorization'),'Bearer test');
});

test('fallback is restricted to previous hashed JS and CSS chunks',async()=>{
  const {DB,send,seen}=setup();
  await activate(DB,null,{slot:'a',run:1},site);
  for(const path of ['/','/assets/a.js','/api/1/session','/media/file.png']) assert.equal((await send(path)).status,404);
  assert.ok(seen.every(r=>r.name==='a'));
  const result=await send('/assets/main-abcdefgh.js',{headers:{cookie:'secret=private'}});
  assert.equal(result.status,200);
  assert.equal(seen.at(-1).name,'b');
  assert.equal(seen.at(-1).request.headers.get('cookie'),null);
});
