import assert from 'node:assert/strict';
import {test} from 'node:test';
import {bindings} from './site-db.mjs';
import {visitor,root,uuid} from './visitor.mjs';
import app from '../worker/app.mjs';

const settings={game:'cs2',mode:'competitive',mic:true,region:'asia'};
const invite=(a,b,code=200,opts={})=>a.ask('/match/invite',{peer:b.id,...settings,...opts},code);
const answer=(a,id,action,code=200)=>a.ask('/match/invite/'+id,{action,mic:false},code);
const summary=async a=>(await a.ask('/updates')).party;
const ticket=async a=>(await summary(a)).current.ticketId;
const status=(a,id)=>a.ask('/match/status?ticketId='+id);
const enter=(a,code=200)=>a.ask('/match/join',{...settings,ticketId:uuid()},code);
const connect=async(a,b)=>{
  const {requestId}=await a.ask('/friends/add',{friendId:b.id});
  await b.ask('/friends/requests/'+requestId,{action:'accept'});
};
const setup=async(n=2)=>{
  const env=bindings(),db=env.DB.db;
  const players=await Promise.all(Array.from({length:n},(_,i)=>visitor(env).signup('Player '+i)));
  await connect(players[0],players[1]);
  return {env,db,players};
};
const seats=db=>db.prepare('SELECT count(*) n FROM seats').get().n;
const post=async(env,user,path,input)=>{
  const req=new Request(root+'/api/1'+path,{method:'POST',headers:{Origin:root,cookie:user.cookie(),
    'Content-Type':'application/json'},body:JSON.stringify(input)});
  return (await app.fetch(req,env)).status;
};

test('private invite needs two friends, explicit consent and independent tickets, public players never take either seat',async()=>{
  const {db,env,players:[a,b,c]}=await setup(3);
  await invite(visitor(env),b,401);
  await invite(a,a,400);
  await invite(c,a,409);
  await invite(a,b,400,{region:'invalid'});
  const {id,expires}=await invite(a,b);
  assert.equal(seats(db),0);
  const sent=await summary(a),inbox=await summary(b);
  assert.equal(sent.invitations[0].peer,b.id);
  assert.equal(sent.invitations[0].outgoing,true);
  assert.equal(inbox.invitations[0].outgoing,false);
  assert.equal(inbox.invitations[0].peer,a.id);
  assert.equal(inbox.invitations[0].id,id);
  assert.ok(expires>sent.now+115000&&expires<=sent.now+120000);
  assert.equal(inbox.current,null);
  assert.deepEqual((await summary(c)).invitations,[]);
  await answer(a,id,'accept',409);
  await answer(c,id,'accept',409);
  await answer(b,id,'cancel',409);
  await b.ask('/match/invite/'+id,{action:'accept'},400);
  await enter(a,409);
  const stranger=await enter(c);
  assert.equal(stranger.status,'searching');
  assert.equal((await summary(c)).current.startedAt,Date.parse(stranger.startedAt));
  const {ticketId}=await answer(b,id,'accept');
  const host=await ticket(a);
  assert.notEqual(host,ticketId);
  assert.equal((await summary(a)).invitations.length,0);
  assert.equal((await summary(b)).current.privateRoom,true);
  assert.equal((await summary(c)).current.paired,false);
  const room=await status(a,host);
  assert.equal(room.opponent.id,b.id);
  assert.equal(room.opponent.mic,false);
  assert.equal(room.privateRoom,true);
  assert.equal(room.region,'asia');
  assert.equal(room.mode,'competitive');
  assert.equal((await status(c,host)).status,'idle');
  assert(!JSON.stringify(await summary(a)).includes(ticketId));
  const common={matchId:room.matchId};
  await a.ask('/match/ready',{...common,ticketId:host,gameTag:'my-id'});
  assert.equal((await status(b,ticketId)).opponent.gameTag,undefined);
  const ready=await b.ask('/match/ready',{...common,ticketId,gameTag:'peer-id'});
  assert.equal(ready.opponent.gameTag,'my-id');
  await b.ask('/match/message',{...common,ticketId,text:'party!',id:uuid()});
  assert.equal((await status(a,host)).messages[0].text,'party!');
  await a.ask('/match/leave',{ticketId:host});
  assert.equal((await summary(b)).current,null);
  assert.equal((await status(c,stranger.ticketId)).status,'searching');
  assert.equal(db.prepare('SELECT count(*) n FROM room_messages').get().n,0);
  await answer(b,id,'accept',409);
});

test('decline, cancel and time limits are final and cannot be used on behalf of another player',async()=>{
  const {db,players:[a,b,c]}=await setup(3);
  const first=await invite(a,b);
  await answer(c,first.id,'cancel',409);
  await answer(a,first.id,'decline',409);
  await answer(b,first.id,'decline');
  await answer(b,first.id,'accept',409);
  const second=await invite(b,a);
  await answer(b,second.id,'cancel');
  await answer(a,second.id,'accept',409);
  const third=await invite(a,b);
  db.prepare('UPDATE duo_invites SET expires=? WHERE id=?').run(Date.now()-1,third.id);
  assert.equal((await summary(a)).invitations.length,0);
  await answer(b,third.id,'accept',409);
  assert.equal(seats(db),0);
  assert.equal((await enter(a)).status,'searching');
});

test('invite privacy invalidates pending cards, survives old clients and is rechecked at accept time',async()=>{
  const {players:[a,b,c]}=await setup(3);
  await connect(b,c);
  const first=await invite(a,b);
  const prefs={presence:false,allowRequests:true};
  await b.ask('/privacy',{...prefs,allowInvites:'yes'},400,'PUT');
  await b.ask('/privacy',{...prefs,allowInvites:false},200,'PUT');
  await b.ask('/privacy',prefs,200,'PUT');
  assert.equal((await b.ask('/friends')).allowInvites,false);
  assert.deepEqual((await summary(a)).invitations,[]);
  await answer(b,first.id,'accept',409);
  await invite(c,b,409);
  await b.ask('/privacy',{...prefs,allowInvites:true},200,'PUT');
  assert.equal((await b.ask('/friends')).allowInvites,true);
  await invite(c,b);
  assert.equal((await summary(b)).invitations.length,1);
});

test('friend removal, blocking and deletion do not leave a private invitation or an orphan room',async()=>{
  for(const action of ['remove','block','delete']){
    const {players:[a,b],db}=await setup();
    const tearDown=async()=>{
      if(action==='remove')await a.ask('/friends/'+b.id,null,200,'DELETE');
      if(action==='block')await b.ask('/blocks',{peer:a.id});
      if(action==='delete')await a.ask('/account',{confirm:a.id,password:a.login.password},200,'DELETE');
    };
    if(action!=='delete'){
      const pending=await invite(a,b);
      await tearDown();
      await answer(b,pending.id,'accept',409);
      if(action==='block')await b.ask('/blocks/'+a.id,null,200,'DELETE');
      await connect(a,b);
    }
    await answer(b,(await invite(a,b)).id,'accept');
    assert.equal(seats(db),2);
    await tearDown();
    assert.equal(seats(db),0);
    assert.equal((await summary(b)).current,null);
  }
});

test('two simultaneous acceptances can only claim one pair and cancel every competing invitation',async()=>{
  const {env,db,players:[a,b,c]}=await setup(3);
  await connect(b,c);
  const x=await invite(a,b),y=await invite(c,b);
  assert.equal((await summary(b)).invitations.length,2);
  const accept=id=>post(env,b,'/match/invite/'+id,{action:'accept',mic:true});
  const codes=await Promise.all([accept(x.id),accept(y.id),accept(x.id)]);
  assert.deepEqual(codes.sort(),[200,409,409]);
  assert.equal(seats(db),2);
  assert.equal(db.prepare('SELECT count(DISTINCT room) n FROM seats').get().n,1);
  for(const user of [a,b,c])assert.equal((await summary(user)).invitations.length,0);
});

test('a public join racing a private reply never takes over a previously allocated seat',async()=>{
  const {env,db,players:[a,b,c]}=await setup(3);
  const {id}=await invite(a,b);
  await enter(c);
  const result=await Promise.all([
    post(env,b,'/match/join',{...settings,ticketId:uuid()}),
    post(env,b,'/match/invite/'+id,{action:'accept',mic:true})
  ]);
  assert.deepEqual([...result].sort(),[200,409]);
  assert.equal((await summary(a)).invitations.length,0);
  assert.equal((await summary(b)).current.privateRoom,result[1]===200);
  assert.equal(seats(db),result[1]===200?3:2);
  const mine=await status(b,await ticket(b));
  assert.equal(mine.opponent.id,result[1]===200?a.id:c.id);
});

test('a pending sender cannot double book, send during mute, or accept after a restriction',async()=>{
  const {db,players:[a,b,c]}=await setup(3);
  await connect(a,c);
  const req=await invite(a,b);
  await invite(a,c,409);
  await invite(b,a,409);
  db.prepare("INSERT INTO restrictions VALUES (?,'mute',?)").run(a.id,Date.now()+60000);
  await answer(b,req.id,'accept',409);
  await invite(a,c,423);
  db.prepare("DELETE FROM restrictions WHERE player=?").run(a.id);
  db.prepare("INSERT INTO restrictions VALUES (?,'ban',?)").run(a.id,Date.now()+60000);
  await answer(b,req.id,'accept',409);
  assert.equal(seats(db),0);
});

test('a pending invite ends with its issuing session, but a different device can safely sign out',async()=>{
  for(const action of ['logout','device','others']){
    const {env,db,players:[a,b]}=await setup();
    const second=visitor(env);
    await second.ask('/session/login',a.login);
    const {id}=await invite(a,b);
    if(action==='logout'){
      await second.ask('/session/logout',{});
      assert.equal((await summary(b)).invitations[0].id,id);
      await a.ask('/session/logout',{});
    }else{
      const devices=(await second.ask('/security')).sessions;
      await second.ask('/security/revoke',{id:action==='device'?devices.find(d=>!d.current).id:'others'});
    }
    assert.equal((await summary(b)).invitations.length,0);
    await answer(b,id,'accept',409);
    assert.equal(seats(db),0);
  }
});

test('entering a public queue closes incoming invites, and removing a friendship does not end a public duo',async()=>{
  const {players:[a,b]}=await setup();
  const {id}=await invite(a,b);
  const search=await enter(b);
  assert.equal(search.status,'searching');
  assert.deepEqual((await summary(a)).invitations,[]);
  await answer(b,id,'accept',409);
  const room=await enter(a);
  assert.equal(room.privateRoom,false);
  await a.ask('/friends/'+b.id,null,200,'DELETE');
  assert.equal((await status(b,search.ticketId)).matchId,room.matchId);
});

test('accept and withdraw racing each other cannot leave a partial room',async()=>{
  const {env,db,players:[a,b]}=await setup();
  const {id}=await invite(a,b);
  const codes=await Promise.all([
    post(env,a,'/match/invite/'+id,{action:'cancel'}),
    post(env,b,'/match/invite/'+id,{action:'accept',mic:true})
  ]);
  assert.deepEqual([...codes].sort(),[200,409]);
  assert.equal(seats(db),codes[1]===200?2:0);
  for(const actor of [a,b])assert.deepEqual((await summary(actor)).invitations,[]);
});

test('declining repeat invitations applies the per-friend cool down without affecting another friend',async t=>{
  const {players:[a,b,c]}=await setup(3);
  const now=Date.now();
  t.mock.method(Date,'now',()=>now);
  await connect(a,c);
  for(let n=0;n<2;n++)await answer(b,(await invite(a,b)).id,'decline');
  await invite(a,b,429);
  await invite(a,c);
  assert.equal((await summary(c)).invitations[0].peer,a.id);
});

test('private room inactivity and readiness deadlines clear both seats and never expose a stale game ID',async()=>{
  for(const reason of ['heartbeat','deadline']){
    const {db,players:[a,b]}=await setup();
    const {ticketId}=await answer(b,(await invite(a,b)).id,'accept');
    const host=await ticket(a);
    const room=await status(a,host);
    await a.ask('/match/ready',{ticketId:host,matchId:room.matchId,gameTag:'one-sided'});
    if(reason==='heartbeat')db.prepare('UPDATE seats SET heartbeat=? WHERE player=?').run(Date.now()-46000,a.id);
    else db.prepare('UPDATE seats SET deadline=?').run(Date.now()-1);
    assert.equal((await summary(b)).current,null);
    assert.deepEqual(await status(b,ticketId),{status:'idle'});
    assert.equal(seats(db),0);
    assert.deepEqual(await status(a,host),{status:'idle'});
    assert.deepEqual((await summary(a)).invitations,[]);
  }
});

test('the inbox holds five invitations, releases space after decline and clears on accepting just one',async()=>{
  const {players:[target,...senders],db}=await setup(7);
  for(const friend of senders.slice(1))await connect(friend,target);
  const invitations=[];
  for(const friend of senders.slice(0,5))invitations.push(await invite(friend,target));
  await invite(senders[5],target,409);
  assert.equal((await summary(target)).invitations.length,5);
  await answer(target,invitations[0].id,'decline');
  const chosen=await invite(senders[5],target);
  await answer(target,chosen.id,'accept');
  assert.equal(seats(db),2);
  for(const actor of [target,...senders])assert.deepEqual((await summary(actor)).invitations,[]);
  for(const other of senders.slice(0,5))assert.equal((await summary(other)).current,null);
  assert.equal((await status(target,await ticket(target))).opponent.id,senders[5].id);
});
