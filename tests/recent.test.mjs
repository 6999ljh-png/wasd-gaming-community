import assert from 'node:assert/strict';
import {test} from 'node:test';
import {bindings} from './site-db.mjs';
import {visitor,uuid} from './visitor.mjs';

const day=86400000;
const settings={game:'cs2',mode:'competitive',mic:true,region:'asia'};
const setup=async(n=2)=>{
  const env=bindings();
  const people=await Promise.all(Array.from({length:n},(_,i)=>visitor(env).signup('Player '+i)));
  return {env,db:env.DB.db,people};
};
const connect=async(a,b)=>{
  const {requestId}=await a.ask('/friends/add',{friendId:b.id});
  await b.ask('/friends/requests/'+requestId,{action:'accept'});
};
const recent=async a=>(await a.ask('/match/recent')).teammates;
const total=db=>db.prepare('SELECT count(*) AS n FROM recent_teammates').get().n;
const forget=(a,b)=>a.ask('/match/recent'+(b?'/'+b.id:''),null,200,'DELETE');
const privacy=(a,value,code=200)=>a.ask('/privacy',{presence:false,allowRequests:true,rememberTeammates:value},code,'PUT');
const team=async(a,b,opts={})=>{
  const ta=uuid(),tb=uuid();
  const wait=await a.ask('/match/join',{...settings,...opts,region:'any',ticketId:ta});
  assert.equal(wait.status,'searching');
  const {matchId}=await b.ask('/match/join',{...settings,...opts,ticketId:tb});
  const seat=actor=>({matchId,ticketId:actor===a?ta:tb});
  const ready=(actor,remember=true,code=200)=>actor.ask('/match/ready',{...seat(actor),remember,gameTag:'private#tag'},code);
  const leave=()=>a.ask('/match/leave',{ticketId:ta});
  return {matchId,ta,tb,seat,ready,leave};
};
const complete=async(a,b,opts={})=>{
  const room=await team(a,b,opts);
  await room.ready(a);
  await room.ready(b);
  await room.leave();
  return room;
};

test('recent teammates require mutual readiness, never include game IDs, chat, presence, or another account’s list',async()=>{
  const {env,db,people:[a,b,c]}=await setup(3);
  const anonymous=visitor(env);
  await anonymous.ask('/match/recent',null,401);
  await anonymous.ask('/match/recent/'+b.id,null,401,'DELETE');
  await a.ask('/match/recent/'+a.id,null,400,'DELETE');
  const {matchId,seat,ready,leave}=await team(a,b);
  await ready(a,'yes',400);
  await a.ask('/match/message',{...seat(a),id:uuid(),text:'private chat'});
  await ready(a);
  assert.equal(total(db),0);
  await b.ask('/match/ready',{...seat(a),remember:true},409);
  assert.equal(total(db),0);
  await ready(b);
  assert.equal(total(db),2);
  const [mine]=await recent(a);
  assert.deepEqual(mine,{peer:b.id,name:'Player 1',avatar:mine.avatar,game:'cs2',mode:'competitive',region:'asia',pairedAt:mine.pairedAt});
  assert.ok(mine.pairedAt>0&&mine.pairedAt<=Date.now());
  assert.equal((await recent(b))[0].region,'asia');
  assert.equal((await recent(b))[0].peer,a.id);
  assert.equal(JSON.stringify(mine).includes(matchId),false);
  assert.deepEqual((await c.ask('/match/recent?player='+a.id)).teammates,[]);
  await forget(c,b);
  await forget(c);
  assert.equal(total(db),2);
  await a.ask('/match/invite',{...settings,peer:b.id},409);
  await leave();
  assert.equal(db.prepare('SELECT count(*) AS n FROM room_messages').get().n,0);
  assert.deepEqual(await recent(a),[mine]);
  await a.ask('/match/invite',{...settings,peer:b.id},409);
  await a.ask('/messages/send',{id:uuid(),recipientId:b.id,content:'not friends'},403);
});

test('no storage on early leave, a per-room opt-out or a legacy client, and no reconstruction from retries',async()=>{
  for(const variant of ['leave','deny','legacy']){
    const {db,people:[a,b]}=await setup();
    const {ready,seat,leave}=await team(a,b);
    await ready(a);
    if(variant==='deny')await ready(b,false);
    if(variant==='legacy')await b.ask('/match/ready',seat(b));
    if(variant!=='leave')await ready(b,true);
    await leave();
    assert.equal(total(db),0);
  }
});

test('concurrent readiness saves once, forgetting is account scoped and only a fresh pairing restores a card',async t=>{
  const {db,people:[a,b]}=await setup();
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const {ready,leave}=await team(a,b);
  await Promise.all([ready(a),ready(b),ready(a),ready(b)]);
  const snapshot=await recent(b);
  assert.equal(total(db),2);
  now+=5000;
  await forget(a,b);
  await ready(a);
  await ready(b);
  assert.deepEqual(await recent(a),[]);
  assert.deepEqual(await recent(b),snapshot);
  await leave();
  await complete(a,b,{mode:'casual',game:'lol',region:'eu'});
  assert.equal(total(db),2);
  for(const actor of [a,b]){
    const [row]=await recent(actor);
    assert.equal(row.pairedAt,now);
    assert.equal(row.game,'lol');
    assert.equal(row.mode,'casual');
    assert.equal(row.region,'eu');
  }
  await forget(a);
  assert.equal(total(db),1);
  assert.equal((await recent(b))[0].peer,a.id);
});

test('account opt-out erases both sides and old privacy clients and concurrent ready cannot turn it back on',async()=>{
  const {db,people:[a,b]}=await setup();
  assert.equal((await a.ask('/friends')).rememberTeammates,true);
  await complete(a,b);
  const room=await team(a,b);
  await room.ready(a);
  await privacy(a,'yes',400);
  await privacy(a,false);
  await a.ask('/privacy',{presence:true,allowRequests:true,allowInvites:true},200,'PUT');
  assert.equal((await a.ask('/friends')).rememberTeammates,false);
  assert.equal(total(db),0);
  await privacy(a,true);
  await room.ready(b);
  assert.equal(total(db),0);
  await room.leave();
  await privacy(a,false);
  await complete(a,b);
  assert.equal(total(db),0);
  await privacy(a,true);
  await complete(a,b);
  assert.equal(total(db),2);
});

test('private rooms are remembered only when both agree, removed friendships, blocks and deletion clear both sides',async()=>{
  for(const reason of ['unfriend','block','account']){
    const {db,people:[a,b]}=await setup();
    await connect(a,b);
    const {id}=await a.ask('/match/invite',{...settings,peer:b.id});
    await b.ask('/match/invite/'+id,{action:'accept',mic:false});
    for(const actor of [a,b]){
      const {ticketId}=(await actor.ask('/updates')).party.current;
      const {matchId}=await actor.ask('/match/status?ticketId='+ticketId);
      await actor.ask('/match/ready',{ticketId,matchId,remember:true});
    }
    assert.equal(total(db),2);
    if(reason==='unfriend')await a.ask('/friends/'+b.id,null,200,'DELETE');
    if(reason==='block'){
      await a.ask('/blocks',{peer:b.id});
      await a.ask('/blocks/'+b.id,null,200,'DELETE');
    }
    if(reason==='account')await a.ask('/account',{confirm:a.id,password:a.login.password},200,'DELETE');
    assert.equal(total(db),0);
    assert.deepEqual(await recent(b),[]);
  }
});

test('history caps each player at 20 distinct peers and expires at seven days without relying on a cleanup job',async t=>{
  const {db,people:[a,...others]}=await setup(22);
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  for(const b of others){
    await complete(a,b);
    now+=61000;
  }
  const mine=await recent(a);
  assert.deepEqual(mine.map(p=>p.peer),others.slice(1).reverse().map(u=>u.id));
  assert.equal((await recent(others[0])).length,1);
  assert.equal(total(db),41);
  now=mine[0].pairedAt+7*day-1;
  assert.deepEqual(await recent(a),[mine[0]]);
  now+=1;
  assert.deepEqual(await recent(a),[]);
  assert.equal(total(db),0);
});

test('the in-room shortcut reflects only the viewer’s saved record, even with an older card for this peer',async()=>{
  const {people:[a,b]}=await setup();
  let room=await team(a,b);
  const saved=async user=>(await user.ask('/match/status?ticketId='+room.seat(user).ticketId)).remembered;
  await room.ready(a);
  assert.equal(await saved(a),false);
  await room.ready(b);
  assert.equal(await saved(a),true);
  await forget(a);
  assert.equal(await saved(a),false);
  assert.equal(await saved(b),true);
  await room.leave();
  room=await team(a,b);
  await room.ready(a,false);
  await room.ready(b);
  assert.equal(await saved(b),false);
  assert.equal((await recent(b)).length,1);
});

test('independent preference updates avoid overwriting a different device’s settings',async()=>{
  const {people:[a]}=await setup();
  await a.ask('/privacy',{},400,'PUT');
  await a.ask('/privacy',{rememberTeammates:null},400,'PUT');
  await a.ask('/privacy',{allowInvites:false},200,'PUT');
  await a.ask('/privacy',{rememberTeammates:false},200,'PUT');
  await a.ask('/privacy',{allowRequests:false},200,'PUT');
  await a.ask('/privacy',{presence:false},200,'PUT');
  const prefs=await a.ask('/friends');
  for(const field of ['allowInvites','allowRequests','presence','rememberTeammates'])assert.equal(prefs[field],false);
});

test('positive feedback requires this consented encounter, is revocable and anonymous under the three-person threshold',async()=>{
  const {people:[a,b,c,d],db}=await setup(4);
  const mark=async(p,tag,status=200,pairedAt)=>
    p.ask('/match/feedback',{peer:a.id,pairedAt:pairedAt??(await recent(p))[0].pairedAt,tag},status);
  const badges=async()=>(await b.ask('/match/kudos/'+a.id)).tags;
  await mark(b,'team',409,Date.now());
  for(const p of [b,c,d]){
    await complete(a,p);
    assert.deepEqual(await badges(),[]);
    await mark(p,'team');
    assert.equal((await recent(p))[0].commendation,'team');
  }
  assert.deepEqual(await badges(),['team']);
  assert((await recent(a)).every(p=>!p.commendation));
  await mark(c,'bad',400);
  await mark(c,null);
  assert.deepEqual(await badges(),[]);
  await mark(c,'team');
  assert.deepEqual(await badges(),['team']);
  const before=(await recent(c))[0].pairedAt;
  await complete(a,c);
  assert.deepEqual(await badges(),[]);
  await mark(c,'team',409,before);
  await mark(c,'team');
  await forget(c,a);
  assert.deepEqual(await badges(),[]);
  db.prepare('UPDATE recent_teammates SET paired_at=1 WHERE player=?').run(d.id);
  await mark(d,'guide',409,1);
  assert.equal((await recent(d)).length,0);
});

test('pausing excludes both players from public cards, quick squads and random duos. It can be undone privately',async()=>{
  const {people:[a,b],db}=await setup();
  await complete(a,b);
  const ta=uuid(),tb=uuid();
  await a.ask('/match/join',{...settings,listed:true,ticketId:ta});
  const {id:listingId}=(await b.ask('/match/board')).listings[0];
  const pairedAt=(await recent(a))[0].pairedAt;
  const pause=()=>a.ask('/match/feedback',{peer:b.id,pairedAt,pause:true});
  const {expires}=await pause();
  assert.equal((await pause()).expires,expires);
  assert.equal((await recent(a))[0].pauseUntil,expires);
  assert.equal((await recent(b))[0].pauseUntil,undefined);
  assert.equal((await b.ask('/match/paused')).players.length,0);
  assert.equal((await b.ask('/match/board')).listings.length,0);
  await b.ask('/match/board/join',{...settings,listingId},409);
  assert.equal((await b.ask('/match/join',{...settings,ticketId:tb})).status,'searching');
  for(const [p,ticketId] of [[a,ta],[b,tb]])await p.ask('/match/leave',{ticketId});
  const start=p=>p.ask('/squads/enter',{...settings,action:'quick',capacity:4});
  const squad=await start(a);
  assert.equal((await b.ask('/squads')).rooms.length,0);
  await b.ask('/squads/enter',{action:'join',mic:true,room:squad.id},409);
  assert.notEqual((await start(b)).id,squad.id);
  assert.equal((await a.ask('/match/paused')).players[0].peer,b.id);
  await a.ask('/match/paused/'+b.id,null,200,'DELETE');
  assert.equal((await a.ask('/match/paused')).players.length,0);
  assert.equal((await b.ask('/squads')).rooms[0].id,squad.id);
  await pause();
  db.prepare('UPDATE match_pauses SET expires=1').run();
  assert.equal((await b.ask('/squads')).rooms[0].id,squad.id);
  await pause();
  await b.ask('/blocks',{peer:a.id});
  assert.equal(db.prepare('SELECT count(*) n FROM match_pauses').get().n,0);
});

test('a missed ready update can be recovered only by the ticket owner for a completed round',async()=>{
  const {db,people:[a,b,other]}=await setup(3);
  const status=(actor,ticket)=>actor.ask('/match/status?ticketId='+ticket);
  const cancelled=await team(a,b);
  await cancelled.ready(b);
  await cancelled.leave();
  assert.deepEqual(await status(b,cancelled.tb),{status:'idle'});

  const saved=await complete(a,b);
  assert.deepEqual(await status(b,saved.tb),{status:'idle',completed:true,remembered:true});
  assert.deepEqual(await status(other,saved.tb),{status:'idle'});
  assert.deepEqual(await status(a,saved.tb),{status:'idle'});

  // An older pairing with the same teammate cannot override this opt-out.
  const privateRound=await team(a,b);
  const {ta,tb,ready,leave}=privateRound;
  await ready(b);
  await ready(a,false);
  await leave();
  await leave();
  for(const [player,ticket] of [[a,ta],[b,tb]]){
    assert.deepEqual(await status(player,ticket),{status:'idle',completed:true,remembered:false});
    db.prepare('UPDATE closed_seats SET expires=? WHERE ticket=?').run(Date.now()-1,ticket);
    assert.deepEqual(await status(player,ticket),{status:'idle'});
  }
});

test('a stale heartbeat is a completion only if both players were ready',async()=>{
  const {db,people:[a,b]}=await setup();
  for(const both of [false,true]){
    const r=await team(a,b);
    await r.ready(b,false);
    if(both)await r.ready(a,false);
    db.prepare('UPDATE seats SET heartbeat=? WHERE ticket=?').run(Date.now()-50000,r.ta);
    assert.deepEqual(await b.ask('/match/status?ticketId='+r.tb),
      both?{status:'idle',completed:true,remembered:false}:{status:'idle'});
    assert.equal(total(db),0);
  }
});
