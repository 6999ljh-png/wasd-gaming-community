import {test} from 'node:test';
import assert from 'node:assert/strict';
import {base64url} from 'jose';
import {bindings} from './site-db.mjs';
import {uuid,visitor} from './visitor.mjs';
import {quietAt,storyWindow} from '../worker/story-push.mjs';
import {drainStories,enqueueStory,gather,spacing} from '../worker/story-delivery.mjs';

const path='/forum/story-push',stories='/forum/stories';
const time={locale:'zh-CN',zone:'Asia/Shanghai',quiet:null};
async function subscription(){
  const pair=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
  const p256dh=base64url.encode(new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey)));
  return {endpoint:'https://web.push.apple.com/'+uuid(),keys:{p256dh,auth:base64url.encode(crypto.getRandomValues(new Uint8Array(16)))}};
}
async function setup(t){
  const env={...bindings(),WASD_ARCHIVE_KEY:'ab'.repeat(32)},db=env.DB.db;
  const logs=[],schedules=[],statuses=[];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    logs.push({url,...options});
    return new Response(null,{status:statuses.shift()??201,headers:{'Retry-After':'90'}});
  });
  const [a,b]=await Promise.all(['发起人','收件人'].map(n=>visitor(env).signup(n)));
  const {requestId}=await a.ask('/friends/add',{friendId:b.id});
  await b.ask('/friends/requests/'+requestId,{action:'accept'});
  const {publicKey}=await b.ask('/match/push-key',{});
  const enable=async(p=b,owner=b.id,sub,extra={})=>{
    const data={owner,publicKey,...time,subscription:sub||await subscription(),...extra};
    const {devices}=await p.ask(path,data);
    return {data,devices,current:devices[0]};
  };
  const fake={...env,SIGNALS:{getByName:name=>({scheduleStories:async(bucket,at)=>schedules.push({name,bucket,at})})}};
  const post=async()=> (await a.ask('/posts',{content:'集合地点 '+uuid()})).post.id;
  const privatePost=async(viewer=b)=> (await a.ask(stories,{owner:a.id,scope:'selected',viewers:[viewer.id],
    studioKey:uuid(),content:'只有好友能看见 '+uuid()})).id;
  const queue=async id=>enqueueStory(fake,a.id,id);
  const jobs=()=>db.prepare('SELECT * FROM story_push_jobs').all();
  const device=()=>db.prepare('SELECT * FROM story_push_devices ORDER BY added').get();
  const drain=async()=>{
    db.exec('UPDATE story_push_jobs SET due=0');
    return Promise.all([...new Set(jobs().map(j=>j.bucket))].map(bucket=>drainStories(env,bucket)));
  };
  const totals=()=>db.prepare('SELECT sum(accepted) accepted,sum(failed) failed,sum(skipped) skipped,sum(retired) retired FROM story_push_counts').get();
  return {env,db,logs,schedules,statuses,a,b,enable,device,post,privatePost,queue,jobs,drain,totals};
}
const option=(user,revision,value)=>user.ask(stories+'/options',{owner:user.id,revision,...value},200,'PUT');

test('push registration is explicit, sealed, revision checked and scoped to the account and login',async t=>{
  const {a,b,db,env,enable,device,post,jobs,queue,logs}=await setup(t);
  await visitor(env).ask(path,undefined,401);
  const old=await post();
  await queue(old);
  assert.deepEqual((await b.ask(path)).devices,[]);
  const {data,current}=await enable();
  assert.equal(current.current,true);
  assert.match(current.fingerprint,/^[a-f0-9]{64}$/);
  const serialized=JSON.stringify([device(),await b.ask(path)]);
  for(const raw of [data.subscription.endpoint,...Object.values(data.subscription.keys)])assert(!serialized.includes(raw));
  assert.deepEqual((await a.ask(path)).devices,[]);
  await a.ask(path,data,403);
  await b.ask(path,{...data,publicKey:'stale'},409);
  await b.ask(path,{...data,subscription:{...data.subscription,endpoint:'https://example.test/invalid_address'}},400);
  await b.ask(path,{...data,subscription:{...data.subscription,keys:{...data.subscription.keys,auth:'bad'}}},400);
  await b.ask(path,{...data,zone:'Moon/Nowhere'},400);
  await b.ask(path,{...data,quiet:{start:1440,end:60}},400);
  await b.ask(path,{...data,quiet:{start:60,end:60}},400);
  const update={owner:b.id,id:current.id,revision:0,...time,quiet:{start:1380,end:480}};
  assert.deepEqual((await b.ask(path,update,200,'PUT')).devices[0].quiet,update.quiet);
  await b.ask(path,update,409,'PUT');
  await queue(old);
  assert.equal(jobs().length,0);
  const other=visitor(env);
  await other.ask('/session/login',b.login);
  const remote=(await other.ask(path)).devices[0];
  assert.equal(remote.fingerprint,null);
  assert.equal(remote.current,false);
  await other.ask(path+'/test',update,404);
  await other.ask(path,{...update,revision:1},409,'PUT');
  await a.ask(path,{owner:a.id,id:current.id},200,'DELETE');
  assert.equal(device().id,current.id);
  await queue(await post());
  assert.equal(jobs().length,1);
  await other.ask(path,update,200,'DELETE');
  assert(!device());
  assert.equal(jobs().length,0);
  await enable();await queue(await post());
  await b.ask('/session/logout',{});
  assert.equal(db.prepare('SELECT count(*) n FROM story_push_devices').get().n,0);
  assert.equal(jobs().length,0);
  assert.equal(logs.length,0);
});

test('the same subscription cannot inherit a different account’s pending stories',async t=>{
  const {a,b,enable,queue,post,jobs,device}=await setup(t);
  const {data}=await enable();
  await queue(await post());
  await enable(a,a.id,data.subscription);
  assert.equal(device().player,a.id);
  assert.equal((await b.ask(path)).devices.length,0);
  assert.equal(jobs().length,0);
});

test('the explicit test is encrypted, limited to one per minute and excluded from reporting',async t=>{
  const {b,enable,logs,db,statuses,device,totals}=await setup(t);
  const {data,current}=await enable();
  const input={owner:b.id,id:current.id};
  assert.equal((await b.ask(path+'/test',input)).accepted,true);
  await b.ask(path+'/test',input,429);
  assert.equal(logs.length,1);
  const [request]=logs;
  assert.equal(request.url,data.subscription.endpoint);
  assert.equal(request.redirect,'manual');
  assert.equal(request.headers.TTL,'60');
  assert.equal(request.headers.Topic,'wasd-story-test');
  assert.equal(request.headers['Content-Encoding'],'aes128gcm');
  assert.ok(request.headers.Authorization.endsWith('k='+data.publicKey));
  assert(request.body.byteLength>100&&request.body.byteLength<=4096);
  assert(!Buffer.from(request.body).includes('story-test'));
  db.exec('UPDATE story_push_devices SET tested=0');
  statuses.push(410);
  await b.ask(path+'/test',input,410);
  assert(!device());
  assert.equal(totals().accepted,null);
});

test('quiet hours follow local time including midnight, DST and the exclusive end',()=>{
  const muted=(iso,zone='Asia/Shanghai',start=1380,end=480)=>quietAt({zone,quiet_start:start,quiet_end:end},Date.parse(iso));
  assert(!muted('2026-03-01T14:59:59Z'));
  assert(muted('2026-03-01T15:00:00Z'));
  assert(muted('2026-03-01T23:59:59Z'));
  assert(!muted('2026-03-02T00:00:00Z'));
  assert(muted('2026-07-01T16:45:00Z','America/New_York',720,780));
  assert(!muted('2026-02-01T16:45:00Z','America/New_York',720,780));
});

test('provider TTL ends before quiet hours even on a one-minute window or a clock change',()=>{
  const {ttl}=storyWindow({zone:'Asia/Shanghai',quiet_start:1380,quiet_end:1381});
  assert.equal(ttl(Date.parse('2026-08-01T14:56:59Z')),180);
  assert.equal(ttl(Date.parse('2026-08-01T14:57:30Z')),149);
  assert.equal(ttl(Date.parse('2026-08-01T14:59:59Z')),0);
  assert.equal(ttl(Date.parse('2026-08-01T15:00:00Z')),0);
  assert.equal(ttl(Date.parse('2026-08-01T15:01:00Z')),180);
  const dst=storyWindow({zone:'America/New_York',quiet_start:180,quiet_end:210});
  assert.equal(dst.ttl(Date.parse('2026-03-08T06:59:30Z')),29);
});

test('a burst across public and selected posts is batched, leased once and rate limited per device',async t=>{
  const {env,enable,post,privatePost,queue,jobs,schedules,logs,db,device,drain,totals}=await setup(t);
  await enable();
  const now=Date.now(),id=await post();
  await queue(id);await queue(id);await queue(await privatePost());
  assert.equal(jobs().length,2);
  assert.equal(schedules.length,2);
  assert(schedules[0].at>=now+gather);
  assert.equal(schedules[0].name,'story-push:v1:'+device().bucket);
  assert.equal(await drainStories(env,device().bucket),jobs()[0].due);
  assert.equal(logs.length,0);
  await Promise.all([drain(),drain()]);
  assert.deepEqual({...totals()},{accepted:1,failed:0,skipped:0,retired:0});
  assert.equal(jobs().length,0);
  assert.equal(logs.length,1);
  assert.equal(logs[0].headers.Topic,'wasd-stories');
  assert(!Buffer.from(logs[0].body).includes(id));
  assert(device().next_send>=now+spacing);
  await queue(await post());
  assert.deepEqual(await drain(),[device().next_send]);
  assert.equal(logs.length,1);
  db.exec('UPDATE story_push_devices SET next_send=0');
  await drain();
  assert.equal(logs.length,2);
});

test('already read on another device, deleted, withdrawn and no longer visible stories never trigger reminders',async t=>{
  const {a,b,env,db,enable,post,privatePost,queue,jobs,logs,drain,totals}=await setup(t);
  await enable();
  const reader=visitor(env);await reader.ask('/session/login',b.login);
  const pub=await post(),personal=await privatePost();
  await queue(pub);await queue(personal);
  await reader.ask(stories+'/read',{owner:b.id,ids:[pub,personal]},200,'PUT');
  await drain();
  const gone=await post(),revoked=await privatePost();
  await queue(gone);await queue(revoked);
  await a.ask('/posts/'+gone,undefined,200,'DELETE');
  await a.ask(stories+'/'+revoked,{owner:a.id},200,'DELETE');
  await drain();
  await queue(await privatePost());
  await option(a,0,{peer:b.id,mode:'normal',limited:true});
  await drain();
  await queue(await post());
  assert.equal(jobs().length,0);
  db.exec('DELETE FROM limits'); // Start a fresh publish rate window for the separate block case.
  await option(a,1,{peer:b.id,mode:'normal',limited:false});
  await queue(await post());
  await b.ask('/blocks',{peer:a.id});
  await drain();
  assert.equal(logs.length,0);
  assert.equal(totals().skipped,4);
});

test('selected audience, star-only, mute, hide and off apply at both enqueue and dispatch',async t=>{
  const {a,b,env,db,enable,post,privatePost,queue,jobs,logs,drain}=await setup(t);
  const c=await visitor(env).signup('第三人');
  const {requestId}=await a.ask('/friends/add',{friendId:c.id});
  await c.ask('/friends/requests/'+requestId,{action:'accept'});
  await enable();
  await queue(await privatePost(c));
  await option(b,0,{alerts:'stars'});
  await queue(await post());
  assert.equal(jobs().length,0);
  await option(b,1,{peer:a.id,mode:'star',limited:false});
  await queue(await privatePost());
  assert.equal(jobs().length,1);
  await option(b,2,{peer:a.id,mode:'quiet',limited:false});
  await drain();
  await option(b,3,{alerts:'all'});
  await queue(await post());
  assert.equal(jobs().length,0);
  await option(b,4,{peer:a.id,mode:'normal',limited:false});
  await queue(await privatePost());
  await option(b,5,{peer:a.id,mode:'hidden',limited:false});
  await drain();
  db.exec('DELETE FROM limits');
  await option(b,6,{peer:a.id,mode:'normal',limited:false});
  await queue(await post());
  await option(b,7,{alerts:'off'});
  await drain();
  await queue(await post());
  assert.equal(jobs().length,0);
  assert.equal(logs.length,0);
});

test('quiet notifications are discarded, expired sessions and old jobs are skipped, and the provider can retire a device',async t=>{
  const {enable,post,queue,jobs,logs,drain,db,device,statuses,totals}=await setup(t);
  const now=new Date(),minute=now.getUTCHours()*60+now.getUTCMinutes();
  await enable();
  await queue(await post());
  db.prepare("UPDATE story_push_devices SET zone='UTC',quiet_start=?,quiet_end=?").run((minute+1430)%1440,(minute+10)%1440);
  await drain();
  db.exec('UPDATE story_push_devices SET quiet_start=NULL, quiet_end=NULL');
  await queue(await post());db.exec('UPDATE story_push_jobs SET created=0');
  await drain();
  await queue(await post());db.exec('UPDATE sessions SET expires=0 WHERE token_hash IN (SELECT session FROM story_push_devices)');
  await drain();
  assert.equal(logs.length,0);
  assert.equal(jobs().length,0);
  assert.equal(totals().skipped,3);
  db.exec('UPDATE sessions SET expires=9999999999999');
  await queue(await post());
  statuses.push(429,503,410);
  const before=Date.now();
  await drain();
  assert(device().next_send>=before+90000);
  assert.equal(device().retry,1);
  db.exec('UPDATE story_push_devices SET next_send=0');
  await drain();
  assert.equal(device().retry,2);
  db.exec('UPDATE story_push_devices SET next_send=0');
  await drain();
  assert(!device());
  assert.equal(jobs().length,0);
  assert.deepEqual({...totals()},{accepted:0,failed:2,skipped:3,retired:1});
});

test('a fresh story arriving during network I/O survives the prior batch, and redirects never receive a follow-up request',async t=>{
  const {env,enable,queue,post,privatePost,jobs,db,drain,device,totals}=await setup(t);
  await enable();
  await queue(await post());
  const later=await privatePost();
  let sent=0;
  t.mock.method(globalThis,'fetch',async(_,request)=>{
    assert.equal(request.redirect,'manual');
    sent++;
    if(sent===1){
      await queue(later);
      return new Response(null,{status:201});
    }
    return new Response(null,{status:307,headers:{location:'https://example.test/other'}});
  });
  await drain();
  assert.deepEqual(jobs().map(j=>j.story),[later]);
  assert.equal(sent,1);
  const {bucket}=device();
  assert.equal(await drainStories(env,bucket),device().next_send);
  db.exec('UPDATE story_push_devices SET next_send=0');
  await drain();
  assert.equal(sent,2);
  assert.equal(jobs().length,0);
  assert.equal(device().retry,0);
  assert.equal(totals().failed,1);
});

test('a failure for an old subscription cannot retire its replacement or its scheduled work',async t=>{
  const {enable,queue,post,jobs,drain,device}=await setup(t);
  const before=await enable();
  await queue(await post());
  let after;
  t.mock.method(globalThis,'fetch',async()=>{
    after=await enable();
    await queue(await post());
    return new Response(null,{status:410});
  });
  await drain();
  assert.notEqual(before.current.id,after.current.id);
  assert.equal(device().id,after.current.id);
  assert.deepEqual(jobs().map(j=>j.device),[after.current.id]);
});
