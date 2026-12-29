import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bindings} from './site-db.mjs';
import {visitor,uuid,root} from './visitor.mjs';
import {hash,games} from '../worker/db.mjs';
import {evening} from '../worker/match-night.mjs';
import {pushEndpoint} from '../worker/duo-push.mjs';
import app from '../worker/app.mjs';

async function players(n=2){
  const env=bindings();
  const accounts=await Promise.all(Array.from({length:n},(_,i)=>visitor(env).signup('Pilot '+i)));
  return {env,db:env.DB.db,accounts};
}
const join=(p,f={},code=200)=>p.ask('/match/join',{ticketId:uuid(),game:'cs2',mode:'casual',mic:true,...f},code);
const status=(p,t)=>p.ask('/match/status?ticketId='+t.ticketId);
const stop=(p,{ticketId})=>p.ask('/match/leave',{ticketId});
const watch=(p,{ticketId},fields={},code=200)=>p.ask('/match/watch',{ticketId,minutes:30,...fields},code);
const wake=(p,{ticketId,watchUntil},code=200)=>p.ask('/match/wake',{ticketId,watchUntil},code);
const activity=p=>p.ask('/match/activity');
const night=(p,fields,code=200)=>p.ask('/match/night',fields,code);
async function unlock(db,c){
  const subject=await hash('wasd-identity:email:owner@example.test');
  db.prepare('INSERT INTO moderation_owners VALUES(?)').run(subject);
  db.prepare("INSERT INTO account_links VALUES(?,?,'email',?,'o•••@example.test',?)").run(uuid(),c.id,subject,Date.now());
  await c.ask('/admin/session',{password:c.login.password});
}

test('one shared ticket pairs on an alternative, sheds all other games and keeps two-party readiness',async()=>{
  const {accounts:[a,b,c],db}=await players(3);
  const mine=await join(a,{rules:{platform:'pc'},extraGames:['apex','lol'],listed:true});
  assert.deepEqual(mine.extraGames,['apex','lol']);
  assert.deepEqual((await activity(b)).waiting.map(row=>row.game),['apex','cs2','lol']);
  assert.deepEqual((await activity(a)).waiting,[]);
  assert.deepEqual((await b.ask('/match/board')).listings.map(l=>l.game),['cs2']);
  const found=await join(b,{game:'valorant',extraGames:['apex','ow2']});
  assert.equal(found.game,'apex');
  assert.equal(found.status,'found');
  assert.equal(found.opponent.rules,undefined);
  assert.equal(found.opponent.extraGames,undefined);
  assert.equal((await status(a,mine)).matchId,found.matchId);
  assert.equal(db.prepare("SELECT count(*) n FROM seats WHERE extra_games<>'[]' OR listing IS NOT NULL").get().n,0);
  await a.ask('/match/handoff',{ticketId:mine.ticketId},409);
  await watch(a,mine,{},409);
  assert.deepEqual((await activity(c)).waiting,[]);
  assert.equal((await join(c,{game:'lol',extraGames:['apex','cs2']})).status,'searching');
  const ready=(p,t,tag)=>p.ask('/match/ready',{ticketId:t.ticketId,matchId:found.matchId,gameTag:tag});
  await ready(a,mine,'mine#1111');
  assert.equal((await status(b,found)).opponent.gameTag,undefined);
  assert.equal((await ready(b,found,'friend#1234')).opponent.gameTag,'mine#1111');
  assert.equal(db.prepare('SELECT count(*) n FROM duo_samples WHERE confirmed IS NOT NULL').get().n,2);
});

test('alternative titles use private per-game ranks and never relax strict rank, voice, mode or server',async()=>{
  const {accounts:[a,b],db}=await players();
  for(const extraGames of [1,{},['cs2'],['lol','lol'],['unknown'],[false],null])await join(a,{extraGames},400);
  const prefs={extraGames:['lol'],rank:'cs5',mode:'competitive',region:'cn',sameRank:true,sameMic:true};
  await join(a,prefs,400);
  db.prepare('INSERT INTO duo_ranks VALUES(?,?,?)').run(a.id,'lol','gold');
  const t=await join(a,prefs);
  const other={game:'lol',rank:'gold',mode:'competitive',region:'cn'};
  for(const f of [{rank:'plat'},{rank:''},{mic:false},{mode:'casual',rank:''},{region:'eu'}]){
    const temp=await join(b,{...other,...f});
    db.exec('UPDATE seats SET joined=joined-100000');
    assert.equal((await status(a,t)).status,'searching');
    await stop(b,temp);
  }
  const paired=await join(b,other);
  assert.equal(paired.status,'found');
  assert.equal((await status(a,t)).rank,'gold');
  assert.equal(paired.opponent.rank,undefined);
  assert.equal(paired.opponent.tier,undefined);
});

test('a paused intent survives a stale heartbeat privately, only notifies when eligible, and only pairs on wake',async()=>{
  const {accounts:[a,b],db}=await players();
  const t=await join(a,{listed:true,extraGames:['valorant']});
  for(const minutes of [1,0,'15',120])await watch(a,t,{minutes},400);
  await watch(b,t,{},409);
  const w=await watch(a,t,{minutes:15});
  assert.equal(w.watchUntil-w.watchFrom,900000);
  assert.equal(w.listed,false);
  assert.equal(w.push,false);
  db.exec('UPDATE seats SET heartbeat=heartbeat-500000,joined=joined-500000,watch_from=watch_from-500000');
  await a.ask('/match/listing',{ticketId:t.ticketId,listed:true},409);
  assert.deepEqual((await activity(b)).waiting,[]);
  assert.deepEqual((await b.ask('/match/board')).listings,[]);
  assert.equal((await a.ask('/updates')).party.current.watchUntil,w.watchUntil);
  db.prepare('INSERT INTO blocks VALUES(?,?,?)').run(a.id,b.id,Date.now());
  const other=await join(b,{game:'valorant'});
  assert.equal((await status(a,t)).alertAt,null);
  db.exec('DELETE FROM blocks');
  db.prepare('INSERT INTO match_pauses VALUES(?,?,?)').run(b.id,a.id,Date.now()+60000);
  await status(b,other);
  assert.equal((await status(a,t)).alertAt,null);
  db.exec('DELETE FROM match_pauses');
  assert.equal((await status(b,other)).status,'searching');
  const notified=await status(a,t);
  assert.equal(notified.alertGame,'valorant');
  assert.equal(notified.opponent,undefined);
  assert.equal((await a.ask('/updates')).party.current.alertAt,notified.alertAt);
  assert.equal((await status(b,other)).status,'searching');
  assert.equal((await status(a,t)).alertAt,notified.alertAt);
  await wake(a,{...w,watchUntil:w.watchUntil-1},409);
  const pair=await wake(a,w);
  assert.equal(pair.status,'found');
  assert.equal(pair.game,'valorant');
  assert.equal((await status(b,other)).matchId,pair.matchId);
  assert.ok(db.prepare('SELECT max(waited) ms FROM duo_samples').get().ms<50000);
  assert.equal((await status(a,t)).watchUntil,undefined);
});

test('expires, revokes and hands off search tickets without a ghost seat or a stale retry',async()=>{
  const {env,db,accounts:[a,b]}=await players();
  const t=await join(a,{extraGames:games.filter(g=>g!=='cs2')});
  assert.equal((await activity(b)).waiting.length,games.length);
  await a.ask('/match/handoff',{ticketId:t.ticketId});
  await join(a,{ticketId:t.ticketId},409);
  const w=await watch(a,await join(a));
  db.exec('UPDATE seats SET watch_until=0');
  assert.equal((await a.ask('/updates')).party.current,null);
  await wake(a,w,409);
  assert.equal((await status(a,w)).status,'idle');
  const again=await watch(a,await join(a));
  env.DB.db.exec('DELETE FROM sessions WHERE token_hash IN (SELECT watch_session FROM seats)');
  assert.equal(db.prepare('SELECT count(*) n FROM seats WHERE ticket=?').get(again.ticketId).n,0);
  assert.equal((await join(b)).status,'searching');
});

test('China evening calendar rolls forward on the hour and reservations never create a seat',async()=>{
  const at=Date.parse('2026-12-26T12:00:00Z');
  assert.equal(evening(at-1).weekend,true);
  assert.deepEqual(evening(at).slots,[at,at+3600000,at+7200000]);
  assert.deepEqual(evening(at).weekendSlots,[]);
  assert.deepEqual(evening(at-86400000).weekendSlots,evening(at).slots);
  assert.deepEqual(evening(at-5*86400000+7200000).weekendSlots,evening(at).slots);
  assert.deepEqual(evening(at+3600000).slots,[at+3600000,at+7200000]);
  assert.equal(evening(at+10800000).tomorrow,true);
  assert.equal(evening(at+10800000).slots[0],at+86400000);
  assert.equal(evening(at+86400000+10800000).weekend,false);
  const {accounts:[a,b],db,env}=await players();
  const {slots,weekendSlots}=await activity(a),booking={game:'lol',starts:slots[0]};
  await night(visitor(env),booking,401);
  await night(a,{...booking,starts:slots[0]+1},409);
  await night(a,{...booking,game:'none'},400);
  assert.deepEqual((await night(a,booking)).mine,booking);
  assert.deepEqual((await night(b,booking)).bookings,[{...booking,n:2}]);
  assert.deepEqual((await activity(visitor(env))).bookings,[]);
  assert.equal((await a.ask('/updates')).party.current,null);
  db.prepare('INSERT INTO blocks VALUES(?,?,?)').run(a.id,b.id,Date.now());
  assert.deepEqual((await activity(b)).bookings,[{...booking,n:1}]);
  const changed={...booking,game:'cs2'};
  assert.deepEqual((await night(a,changed)).mine,changed);
  await night(a,{...booking,cancel:true},409);
  assert.equal((await night(a,{...changed,cancel:true})).mine,null);
  if(weekendSlots.length){
    const advance={game:'apex',starts:weekendSlots[1]};
    assert.deepEqual((await night(a,advance)).mine,advance);
    assert.equal((await night(a,{...advance,cancel:true})).mine,null);
    await night(a,{...advance,starts:advance.starts+7*86400000},409);
  }
});

test('admin counts once per accepted search, tracks exits separately and protects private data',async()=>{
  const {env,db,accounts:[a,b,admin]}=await players(3);
  const endpoint='/admin/matching';
  await visitor(env).ask(endpoint,null,401);
  await a.ask(endpoint,null,403);
  await unlock(db,admin);
  await admin.ask(endpoint+'?days=45',null,400);
  assert.equal((await admin.ask(endpoint)).summary.waitMs,null);
  const first=await join(a);
  await join(a,{ticketId:first.ticketId});
  db.exec('UPDATE seats SET joined=joined-6000');
  const peer=await join(b);
  const yes=(p,t)=>p.ask('/match/ready',{ticketId:t.ticketId,matchId:peer.matchId});
  await yes(a,first);
  assert.equal((await admin.ask(endpoint)).summary.ready,0);
  await yes(b,peer);
  await stop(a,first);
  await stop(a,await join(a));
  await join(a,{game:'apex'});
  db.exec('UPDATE seats SET heartbeat=0');
  const w=await watch(b,await join(b,{extraGames:['lol']}));
  const result=await admin.ask(endpoint+'?days=1');
  const {waitMs,...summary}=result.summary;
  assert.deepEqual(summary,{attempts:5,matched:2,ready:2,multi:1,watches:1,exits:2});
  assert.ok(waitMs>=3000);
  assert.equal(result.watching,1);
  assert.equal(result.games.find(g=>g.game==='cs2').attempts,4);
  for(const key of [a.id,b.id,w.ticketId,peer.matchId,'Pilot'])assert.ok(!JSON.stringify(result).includes(key));
  db.exec('UPDATE duo_samples SET started=started-90000000');
  assert.equal((await admin.ask(endpoint+'?days=1')).summary.attempts,0);
  assert.equal((await admin.ask(endpoint)).summary.attempts,5);
});

test('Web Push capability is encrypted, restricted to known services, signed, empty and revoked on 410',async t=>{
  const {env,db,accounts:[a,b]}=await players();
  const url='https://fcm.googleapis.com/fcm/send/FAKE_0123456789012345';
  for(const invalid of ['http://127.0.0.1/never',url+'?to=never',url+'#hash',url.replace('.com/','.com.invalid/'),
    url.replace('fcm.google','attacker@fcm.google'),url.replace('/fcm/send','/other')])assert.equal(pushEndpoint(invalid),false);
  assert.ok(pushEndpoint(url));
  env.WASD_ARCHIVE_KEY='ef'.repeat(32);
  const {publicKey}=await a.ask('/match/push-key',{});
  assert.equal(publicKey,(await b.ask('/match/push-key',{})).publicKey);
  const first=await join(a);
  await watch(a,first,{push:{endpoint:url,publicKey:'invalid'}},409);
  await watch(a,first,{push:{endpoint:'https://example.com/pathlong1234',publicKey}},400);
  const w=await watch(a,first,{push:{endpoint:url,publicKey}});
  assert.equal(w.push,true);
  assert.ok(!db.prepare('SELECT push_box FROM seats').get().push_box.includes('FAKE'));
  const requests=[],pending=[];
  t.mock.method(globalThis,'fetch',async(...args)=>{requests.push(args);return new Response(null,{status:410});});
  const response=await app.fetch(new Request(root+'/api/1/match/join',{method:'POST',
    headers:{Origin:root,cookie:b.cookie(),'Content-Type':'application/json'},
    body:JSON.stringify({ticketId:uuid(),game:'cs2',mode:'casual',mic:true})}),env,{waitUntil:p=>pending.push(p)});
  assert.equal(response.status,200);
  await Promise.all(pending);
  assert.equal(requests.length,1);
  const [endpoint,init]=requests[0];
  assert.equal(endpoint,url);
  assert.equal(init.redirect,'manual');
  assert.equal(init.body.length,0);
  assert.ok(init.headers.Authorization.startsWith('vapid t='));
  assert.ok(init.headers.Authorization.endsWith(', k='+publicKey));
  assert.equal((await status(a,w)).push,false);
});

test('time spent waiting for an alert does not loosen the paused player’s rank requirements',async()=>{
  const {accounts:[a,b],db}=await players();
  const w=await watch(a,await join(a,{mode:'competitive',game:'lol',rank:'bronze'}));
  db.exec('UPDATE seats SET joined=joined-100000,watch_from=watch_from-100000');
  const other=await join(b,{mode:'competitive',game:'lol',rank:'diamond'});
  db.prepare('UPDATE seats SET joined=joined-100000 WHERE player=?').run(b.id);
  await status(b,other);
  assert.equal((await status(a,w)).alertAt,null);
  assert.equal((await wake(a,w)).status,'searching');
});

test('a waiting player cannot wake a crowd by refreshing one live ticket',async()=>{
  const {accounts:[a,b,c],db}=await players(3);
  // Different regions prevent either watcher from notifying the other
  // while their pauses are being set up. A third player accepts either.
  await watch(a,await join(a,{region:'cn'}));
  await watch(b,await join(b,{region:'asia'}));
  const t=await join(c);
  for(let i=0;i<3;i++)assert.equal((await status(c,t)).status,'searching');
  assert.equal(db.prepare('SELECT count(*) n FROM seats WHERE alert_at IS NOT NULL').get().n,1);
  db.exec('UPDATE seats SET alert_at=alert_at-61000');
  await status(c,t);
  assert.equal(db.prepare('SELECT count(*) n FROM seats WHERE alert_at IS NOT NULL').get().n,2);
});
