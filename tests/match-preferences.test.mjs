import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bindings} from './site-db.mjs';
import {visitor,uuid} from './visitor.mjs';
const setup=async count=>{
  const env=bindings();
  const players=await Promise.all(Array.from({length:count},(_,i)=>visitor(env).signup('P'+i)));
  const join=async(i,prefs={},expected=200)=>{
    const actor=players[i];
    actor.ticketId=uuid();
    return actor.ask('/match/join',{ticketId:actor.ticketId,game:'cs2',mode:'casual',mic:true,...prefs},expected);
  };
  const status=i=>players[i].ask('/match/status?ticketId='+players[i].ticketId);
  const waited=(ms,i)=>env.DB.db.prepare('UPDATE seats SET joined=? WHERE player=?').run(Date.now()-ms,players[i].id);
  return {players,join,status,waited,db:env.DB.db};
};
test('different selected servers, strict voice preferences and blocks never relax, including older tickets',async()=>{
  const {players,join,status,waited}=await setup(5);
  await players[0].ask('/blocks',{peer:players[3].id});
  await join(0,{region:'cn',skill:2,sameMic:true});
  await join(1,{region:'asia',mic:false});
  await join(2,{region:'cn',mic:false});
  await join(3,{region:'cn',sameMic:true});
  for(let i=0;i<4;i++)waited(95000,i);
  for(let i=0;i<4;i++)assert.equal((await status(i)).status,'searching');
  const room=await join(4,{region:'cn',skill:2,mic:true});
  assert.equal(room.opponent.id,players[0].id);
  assert.equal(room.opponent.region,'cn');
  assert.equal(room.opponent.skill,2);
  assert.equal((await status(0)).sameMic,true);
});
test('queued players match on a later refresh as the mutual skill window expands',async()=>{
  const {players,join,status,waited}=await setup(3);
  await join(0,{skill:1});
  assert.equal((await join(1,{skill:4})).status,'searching');
  assert.equal((await join(2,{skill:2})).status,'searching');
  waited(31000,0);waited(18000,1);
  assert.equal((await status(0)).status,'searching');
  waited(13000,2);
  const room=await status(2);
  assert.equal(room.opponent.id,players[0].id);
  assert.equal((await status(0)).matchId,room.matchId);
  assert.equal((await status(1)).status,'searching');
});
test('after 30s all levels are eligible, independent of new arrivals',async()=>{
  const {players,join,status,waited}=await setup(2);
  await join(0,{skill:1});
  await join(1,{skill:4});
  waited(30500,0);waited(30500,1);
  const [a,b]=await Promise.all([status(0),status(1)]);
  assert.equal(a.opponent.id,players[1].id);
  assert.equal(b.opponent.id,players[0].id);
  assert.equal(a.matchId,b.matchId);
});
test('default settings work with older clients and the closest microphone preference wins',async()=>{
  const {players,join,status}=await setup(3);
  await join(0,{region:'cn',mic:false});
  await join(1,{region:'na'});
  const b=await join(2);
  assert.equal(b.opponent.id,players[1].id);
  assert.equal((await status(0)).status,'searching');
  assert.equal(b.region,'any');assert.equal(b.skill,0);
});
test('profile input is limited to supported types, and a duplicate join cannot rewrite stored preferences',async()=>{
  const {join,status,players}=await setup(1);
  for(const wrong of [{region:'invalid'},{skill:1.5},{skill:5},{sameMic:1}])await join(0,wrong,400);
  await join(0,{region:'asia',skill:3,mic:true});
  await players[0].ask('/match/join',{ticketId:players[0].ticketId,game:'lol',mode:'competitive',mic:false,skill:1,region:'eu'});
  const old=await status(0);
  assert.equal(old.game,'cs2');
  assert.equal(old.region,'asia');
  assert.equal(old.skill,3);
});

test('language and complementary play styles are soft choices and do not outrank queue fairness',async()=>{
  for(const oldest of [true,false]){
    const {players,join,waited}=await setup(4);
    await join(0,{style:'unknown'},400);
    await join(0,{language:'unknown'},400);
    await join(0,{language:'en',region:'na',style:'focus'});
    await join(1,{language:'zh',region:'asia',style:'guide'});
    await join(2,{language:'zh',region:'eu',style:'focus'});
    waited(oldest?61000:5000,0);
    waited(1000,2);
    const found=await join(3,{language:'zh',region:'any',style:'learn'});
    assert.equal(found.opponent.id,players[oldest?0:1].id);
    assert.equal(found.opponent.language,oldest?'en':'zh');
    assert.equal(found.style,'learn');
    assert.equal(found.opponent.style,oldest?'focus':'guide');
  }
});
