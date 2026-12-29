import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

const source=await readFile('src/public/service-worker.js','utf8');
function worker(language='zh-CN',support={}){
  const events={},sent=[],calls=[],windows=[];
  const self={
    navigator:{language,...support.navigator},location:{origin:'https://wasd.example.test'},
    addEventListener:(name,f)=>events[name]=f,
    registration:{showNotification:async(title,options)=>sent.push({title,...options})},
    clients:{matchAll:async()=>windows,openWindow:async url=>calls.push(url)}
  };
  runInNewContext(source,{self,URL,...support.globals});
  const dispatch=async(name,event)=>{
    let done;
    events[name]({...event,waitUntil:promise=>{done=promise;}});
    await done;
  };
  const push=json=>dispatch('push',{data:json&&{json:()=>JSON.parse(json)}});
  const tap=tag=>dispatch('notificationclick',{notification:{tag,close:()=>calls.push('closed'),data:{url:'https://example.net'}}});
  return {push,tap,sent,calls,windows,dispatch};
}

test('service worker distinguishes silent-body match signals, encrypted stories, tests and malformed inputs',async()=>{
  const {push,sent,dispatch}=worker('en');
  let supported;
  await dispatch('message',{data:{type:'wasd-story-support'},ports:[{postMessage:value=>supported=value}]});
  assert.equal(supported,'stories-v1');
  await push();
  await push(JSON.stringify({v:1,kind:'stories',locale:'zh-CN',text:'secret',url:'https://example.net'}));
  await push(JSON.stringify({v:1,kind:'story-test',locale:'zh-TW'}));
  await push('bad data');
  await push(JSON.stringify({v:2,kind:'stories'}));
  assert.deepEqual(sent.map(n=>n.tag),['wasd-duo','wasd-stories','wasd-story-test','wasd-update','wasd-update']);
  assert.match(sent[0].body,/teammate/);assert.match(sent[1].body,/好友更新了动态/);
  assert.match(sent[2].body,/測試/);
  assert(!JSON.stringify(sent).includes('secret'));
  assert(!JSON.stringify(sent).includes('https:'));
  assert(sent.every(n=>n.title==='WASD'&&n.icon==='/wasd-192.png'&&!n.data));
});

test('tapping a push always targets a fixed same-origin route or focuses the existing app',async()=>{
  const {tap,windows,calls}=worker();
  windows.push({url:'https://example.net/',focus:()=>calls.push('wrong')});
  for(const tag of ['wasd-stories','wasd-story-test','wasd-duo','unknown'])await tap(tag);
  assert.deepEqual(calls,['closed','/#/forum/unread','closed','/#/privacy/stories','closed','/#/home','closed','/#/home']);
  calls.splice(0);
  windows.push({url:'https://wasd.example.test/#/home',focus:async()=>calls.push('focused'),postMessage:data=>calls.push(data.type)});
  for(const tag of ['wasd-stories','wasd-story-test','wasd-duo'])await tap(tag);
  assert.deepEqual(calls,['closed','focused','wasd-open-stories','closed','focused','wasd-story-settings','closed','focused','wasd-open-match']);
  windows[1].focus=async()=>{throw Error('Closed');};
  await tap('wasd-stories');
  assert.equal(calls.at(-1),'/#/forum/unread');
});

test('only actual story pushes badge the app and a stale client cannot swallow a tap',async()=>{
  const badges=[];
  const {push,tap,windows,calls}=worker('en',{
    navigator:{setAppBadge:async(...args)=>badges.push(args)},
    globals:{MessageChannel,clearTimeout,setTimeout:(fn,ms)=>setTimeout(fn,Math.min(ms,75))}
  });
  await push(JSON.stringify({v:1,kind:'story-test'}));
  await push();
  await push(JSON.stringify({v:1,kind:'stories'}));
  assert.deepEqual(badges,[[]]);
  const client={url:'https://wasd.example.test/',focus:async()=>{},postMessage:(_data,[port])=>{
    port.postMessage('received');port.close();
  }};
  windows.push(client);
  await tap('wasd-stories');
  assert.deepEqual(calls,['closed']);
  client.postMessage=(_data,[port])=>port.close();
  await tap('wasd-story-test');
  assert.deepEqual(calls,['closed','closed','/#/privacy/stories']);
});
