import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchesFile, verifyLiveFile } from '../scripts/verify-file.mjs';

test('only a single Cloudflare detection tag can differ from the published HTML', () => {
  const head = '<body>WASD 游戏社区';
  const tail = '</body>\n</html>\n';
  const extra = '<script>window.__CF$cv$params={};src="/cdn-cgi/challenge-platform/scripts/jsd/main.js";</script>';
  const check = (value, path='/index.html') => matchesFile(path,Buffer.from(head + tail),Buffer.from(value));
  assert.ok(check(head + tail));
  assert.ok(check(head + extra + tail));
  assert.ok(check(head + extra + tail, '/offline.html'));
  assert.ok(!check(head + extra + tail, '/assets/app.js'));
  assert.ok(!check(head + extra + extra + tail));
  assert.ok(!check(head + '<script>alert(1)</script>' + tail));
  assert.ok(!check(head + extra + '<div></div>' + tail));
  assert.ok(!check('WSAD' + extra + tail));
  assert.ok(!check(head + extra + '</body>'));
  assert.ok(!check('<html><body>Checking your browser' + extra + tail));
});

test('read identical bytes once more after a stale deployment header, without accepting a stale release',async()=>{
  const commit='a'.repeat(40),old='b'.repeat(40),original=Buffer.from('poster');
  const file=(revision=old,body=original,status=200)=>new Response(body,{status,headers:{'X-WASD-Commit':revision}});
  const calls=[],answers=[file(),file(commit)];
  const options={
    path:'/art/players.webp',original,marker:commit,commit,
    read:async attempt=>{calls.push(attempt);return answers.shift()},
    wait:async ms=>calls.push(ms),checkMain:async()=>calls.push('main'),
  };
  await verifyLiveFile(options);
  assert.deepEqual(calls,[0,5000,'main',1]);
  for(const responses of [[file(),file()],[file(),file(commit,'changed')],[file(old,'changed')],
      [file(commit,'changed')],[file(old,original,503)]]){
    calls.length=0;
    answers.push(...responses);
    await assert.rejects(verifyLiveFile(options),/Live file verification failed/);
    assert.deepEqual(calls,responses.length===1?[0]:[0,5000,'main',1]);
  }
  answers.push(file());
  calls.length=0;
  await assert.rejects(verifyLiveFile({...options,checkMain:async()=>{throw Error('moved')}}),/moved/);
  assert.deepEqual(calls,[0,5000]);
});
