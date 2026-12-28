import assert from 'node:assert/strict';
import {test} from 'node:test';
import {bindings} from './site-db.mjs';
import {visitor,root,uuid} from './visitor.mjs';
import app from '../worker/app.mjs';

const base={game:'cs2',mode:'competitive',region:'asia',mic:true,sameMic:false,skill:0};
const setup=async(n=2)=>{
  const env=bindings();
  const players=await Promise.all(Array.from({length:n},(_,i)=>visitor(env).signup('Private player '+i)));
  return {env,db:env.DB.db,players};
};
const start=(p,fields={},code=200)=>p.ask('/match/join',{...base,ticketId:uuid(),...fields},code);
const board=async(p,filters='')=>(await p.ask('/match/board'+filters)).listings;
const show=(p,ticketId,listed,code=200)=>p.ask('/match/listing',{ticketId,listed},code);
const take=(p,listingId,fields={},code=200)=>p.ask('/match/board/join',{listingId,...base,...fields},code);
const status=(p,ticketId)=>p.ask('/match/status?ticketId='+ticketId);
const leave=(p,ticketId)=>p.ask('/match/leave',{ticketId});
const summary=async p=>(await p.ask('/updates')).party;
const count=db=>db.prepare('SELECT count(*) AS n FROM seats').get().n;

test('board is opt-in and authenticated, returns anonymous conditions and never accepts another user’s ticket',async()=>{
  const {env,db,players:[a,b]}=await setup();
  const anon=visitor(env);
  await anon.ask('/match/board',null,401);
  await take(anon,uuid(),{},401);
  await show(anon,uuid(),true,401);
  const seat=await start(a);
  assert.equal(seat.listed,false);
  assert.deepEqual(await board(b),[]);
  await show(b,seat.ticketId,true,409);
  await show(a,seat.ticketId,'true',400);
  await start(a,{ticketId:seat.ticketId,listed:true});
  assert.deepEqual(await board(b),[]);
  const on=await show(a,seat.ticketId,true);
  assert.equal(on.listed,true);
  assert.equal(on.startedAt,seat.startedAt);
  assert.deepEqual(await board(a),[]);
  const entries=await board(b);
  assert.equal(entries.length,1);
  const [{id}]=entries;
  assert.match(id,/^[a-f0-9-]{36}$/);
  assert.deepEqual(entries,[{id,...base}]);
  for(const secret of [seat.ticketId,a.id,b.id,a.cookie(),'Private player']){
    assert.equal(JSON.stringify(entries).includes(secret),false);
  }
  assert.equal((await status(b,id)).status,'idle');
  await take(a,id,{},409);
  await show(a,seat.ticketId,true);
  assert.deepEqual(await board(b),entries);
  const off=await show(a,seat.ticketId,false);
  assert.equal(off.listed,false);
  assert.equal(off.startedAt,seat.startedAt);
  assert.equal(count(db),1);
  await show(a,seat.ticketId,true);
  const [next]=await board(b);
  assert.notEqual(next.id,id);
  await take(b,id,{},409);
  assert.equal(count(db),1);
  await leave(a,seat.ticketId);
  assert.deepEqual(await board(b),[]);
  await take(b,next.id,{},409);
  assert.equal(count(db),0);
});

test('taking one exact listing pairs both users, with normal ready, game tag, history and exit protections',async()=>{
  const {db,players:[a,b,c]}=await setup(3);
  const owner=await start(a,{listed:true});
  assert.equal(owner.listed,true);
  const [offer]=await board(b);
  const guest=await take(b,offer.id,{mic:false});
  assert.notEqual(guest.ticketId,owner.ticketId);
  assert.deepEqual(Object.keys(guest),['ticketId']);
  const first=await status(a,owner.ticketId),second=await status(b,guest.ticketId);
  assert.equal(first.matchId,second.matchId);
  assert.equal(first.privateRoom,false);
  assert.equal(first.opponent.id,b.id);
  assert.equal(first.opponent.mic,false);
  assert.equal(second.opponent.id,a.id);
  assert.equal(first.ready,false);
  assert.ok(first.readyUntil);
  assert.equal(db.prepare('SELECT count(*) AS n FROM seats WHERE listing IS NOT NULL OR listed_by IS NOT NULL').get().n,0);
  assert.deepEqual(await board(c),[]);
  await take(c,offer.id,{},409);
  await show(a,owner.ticketId,true,409);
  assert.equal(count(db),2);
  const consent={remember:true,matchId:first.matchId};
  await a.ask('/match/ready',{...consent,ticketId:owner.ticketId,gameTag:'private#1'});
  assert.equal((await status(b,guest.ticketId)).opponent.gameTag,undefined);
  const ready=await b.ask('/match/ready',{...consent,ticketId:guest.ticketId});
  assert.equal(ready.opponent.gameTag,'private#1');
  assert.equal(ready.remembered,true);
  await leave(b,guest.ticketId);
  assert.equal(count(db),0);
  assert.equal((await summary(a)).current,null);
  assert.equal((await a.ask('/match/recent')).teammates[0].peer,b.id);
});

test('filters include open servers, match conditions are enforced on a direct join even after a long wait',async()=>{
  const {db,players:[a,b,c,d]}=await setup(4);
  await start(a,{listed:true,sameMic:true,skill:2});
  await start(b,{listed:true,region:'any',mic:false,skill:1,sameMic:true});
  await start(c,{listed:true,game:'lol',mode:'casual',region:'eu'});
  assert.equal((await board(d)).length,3);
  assert.equal((await board(d,'?game=cs2&region=asia')).length,2);
  const [offer]=await board(d,'?game=cs2&region=asia&mic=on&mode=competitive');
  assert.equal(offer.skill,2);
  const [quiet]=await board(d,'?game=cs2&region=cn');
  assert.equal(quiet.mic,false);
  assert.deepEqual(await board(d,'?game=cs2&mic=off'),[quiet]);
  assert.deepEqual(await board(d,'?game=lol&mode=competitive'),[]);
  for(const filter of ['region=apac','game=invalid','mode=any','mic=true'])await d.ask('/match/board?'+filter,null,400);
  await take(d,'invalid',{},400);
  await take(d,offer.id,{sameMic:1},400);
  await take(d,offer.id,{skill:5},400);
  db.prepare('UPDATE seats SET joined=joined-95000').run();
  for(const fields of [{game:'lol'},{mode:'casual'},{mic:false},{region:'cn'},{skill:3},{skill:4}]){
    await take(d,offer.id,fields,409);
    assert.equal(count(db),3);
  }
  const guest=await take(d,quiet.id,{mic:false,skill:1,region:'na'});
  const room=await status(d,guest.ticketId);
  assert.equal(room.opponent.id,b.id);
  assert.equal(room.region,'na');
  assert.equal(room.opponent.region,'any');
});

test('withdrawal, the 45 second heartbeat cutoff, logout and loss of the publishing session all hide the old card',async()=>{
  const {env,db,players:[a,b]}=await setup();
  const other=visitor(env);
  await other.ask('/session/login',a.login);
  const owner=await start(a,{listed:true});
  const [first]=await board(b);
  await a.ask('/session/logout',{});
  assert.deepEqual(await board(b),[]);
  await take(b,first.id,{},409);
  assert.equal((await status(other,owner.ticketId)).listed,false);
  await show(other,owner.ticketId,true);
  const [next]=await board(b);
  assert.notEqual(first.id,next.id);
  db.prepare('UPDATE sessions SET expires=? WHERE player=?').run(Date.now()-10,a.id);
  assert.deepEqual(await board(b),[]);
  await take(b,next.id,{},409);
  await a.ask('/session/login',a.login);
  await show(a,owner.ticketId,true);
  const [last]=await board(b);
  db.prepare('UPDATE seats SET heartbeat=? WHERE player=?').run(Date.now()-45000,a.id);
  assert.deepEqual(await board(b),[]);
  await take(b,last.id,{},409);
  assert.equal(count(db),0);
});

test('hiding presence is independent of an anonymous search, both block directions and restrictions exclude stale offers',async()=>{
  const {db,players:[a,b,c,d]}=await setup(4);
  await a.ask('/privacy',{presence:false,allowInvites:false},200,'PUT');
  const {ticketId}=await start(a,{listed:true});
  const [offer]=await board(b);
  await a.ask('/blocks',{peer:b.id});
  await c.ask('/blocks',{peer:a.id});
  for(const p of [b,c]){
    assert.deepEqual(await board(p),[]);
    await take(p,offer.id,{},409);
  }
  assert.deepEqual(await board(d),[offer]);
  for(const kind of ['mute','ban']){
    db.prepare('INSERT INTO restrictions VALUES (?,?,?)').run(a.id,kind,Date.now()+60000);
    assert.deepEqual(await board(d),[]);
    await take(d,offer.id,{},409);
    if(kind==='mute'){
      await show(a,ticketId,false);
      await show(a,ticketId,true,423);
      await start(a,{listed:true},423);
    }
    db.prepare('DELETE FROM restrictions WHERE player=?').run(a.id);
    if(kind==='mute'){
      await show(a,ticketId,true);
      Object.assign(offer,(await board(d))[0]);
    }
  }
  assert.equal(count(db),1);
});

const compete=async(env,p,listingId)=>{
  const req=new Request(root+'/api/1/match/board/join',{method:'POST',
    headers:{Origin:root,cookie:p.cookie(),'Content-Type':'application/json'},
    body:JSON.stringify({...base,listingId})});
  return (await app.fetch(req,env)).status;
};

test('simultaneous requests can win one seat only, no fallback after a queue match or a cancellation',async()=>{
  const {env,db,players:[a,b,c,d]}=await setup(4);
  const first=await start(a,{listed:true});
  const [offer]=await board(d);
  const results=await Promise.all([b,c,d].map(p=>compete(env,p,offer.id)));
  assert.deepEqual(results.sort(),[200,409,409]);
  assert.equal(count(db),2);
  assert.equal(db.prepare('SELECT count(DISTINCT room) n FROM seats').get().n,1);
  await leave(a,first.ticketId);
  const next=await start(a,{listed:true});
  const [card]=await board(c);
  assert.equal((await start(b)).status,'found');
  assert.deepEqual(await board(c),[]);
  await take(c,card.id,{},409);
  assert.equal((await summary(c)).current,null);
  await leave(a,next.ticketId);
  const final=await start(a,{listed:true});
  const [old]=await board(c);
  await leave(a,final.ticketId);
  await start(b,{listed:true});
  await take(c,old.id,{},409);
  assert.equal(count(db),1);
  assert.equal((await summary(b)).current.paired,false);
});

test('a taken card does not disturb a current queue, private room, sent invitation or unrelated inbox',async()=>{
  const {db,players:[a,b,c,d]}=await setup(4);
  const {requestId}=await c.ask('/friends/add',{friendId:d.id});
  await d.ask('/friends/requests/'+requestId,{action:'accept'});
  const {id}=await c.ask('/match/invite',{...base,peer:d.id});
  const host=await start(a,{listed:true});
  const [offer]=await board(b);
  const active=await start(b,{game:'lol'});
  await take(b,offer.id,{},409);
  assert.equal((await summary(b)).current.ticketId,active.ticketId);
  await take(c,offer.id,{},409);
  await take(d,offer.id,{region:'eu'},409);
  assert.equal((await summary(d)).invitations[0].id,id);
  assert.equal((await summary(c)).invitations[0].id,id);
  const {ticketId}=await d.ask('/match/invite/'+id,{action:'accept',mic:true});
  await take(d,offer.id,{},409);
  await show(d,ticketId,true,409);
  assert.equal((await status(d,ticketId)).privateRoom,true);
  await leave(d,ticketId);
  await c.ask('/match/invite',{...base,peer:d.id});
  await take(d,offer.id);
  assert.equal((await summary(c)).invitations.length,0);
  assert.equal((await status(a,host.ticketId)).opponent.id,d.id);
  assert.equal(count(db),3);
});

test('a busy board returns the 36 oldest eligible listings and applies filters before limiting results',async t=>{
  const {players:[viewer,...hosts],db}=await setup(41);
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const expected=[];
  for(const [i,player] of hosts.entries()){
    const game=['cs2','lol','valorant','genshin'][Math.floor(i/10)];
    const region=['cn','asia','eu','oce','na'][i%5];
    const mode=i%10<5?'competitive':'casual';
    const {ticketId,status}=await start(player,{game,mode,region,listed:true});
    assert.equal(status,'searching');
    const {listing}=db.prepare('SELECT listing FROM seats WHERE ticket=?').get(ticketId);
    expected.push(listing);
    now+=100;
  }
  const first=await viewer.ask('/match/board');
  assert.equal(first.more,true);
  assert.deepEqual(first.listings.map(x=>x.id),expected.slice(0,36));
  const selected=await viewer.ask('/match/board?game=genshin&mode=casual&region=na');
  assert.equal(selected.more,false);
  assert.deepEqual(selected.listings.map(x=>x.id),expected.slice(-1));
  await viewer.ask('/blocks',{peer:hosts[0].id});
  assert.deepEqual((await board(viewer)).map(x=>x.id),expected.slice(1,37));
  now+=41500;
  assert.deepEqual((await board(viewer)).map(x=>x.id),expected.slice(6));
});

test('posting limits do not prevent withdrawal or cancel the original queue',async t=>{
  const {players:[a,b]}=await setup();
  const now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const {ticketId}=await start(a);
  for(let i=0;i<10;i++){
    await show(a,ticketId,true);
    await show(a,ticketId,false);
  }
  await show(a,ticketId,true,429);
  assert.deepEqual(await board(b),[]);
  assert.equal((await status(a,ticketId)).status,'searching');
  await leave(a,ticketId);
  assert.equal((await summary(a)).current,null);
});
