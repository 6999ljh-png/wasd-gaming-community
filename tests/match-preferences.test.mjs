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

const rankURL=p=>'/users/'+p.id+'/duo-ranks';
const saveRank=(p,rank,game='lol',expected=200)=>p.ask(rankURL(p)+'/'+game,{rank},expected,'PUT');
const ranked={game:'lol',mode:'competitive'};
test('private ranks are scoped to an account and a game, optional, validated and removable',async()=>{
  const {players:[a,b],join,status}=await setup(2);
  await saveRank(a,'gold');await saveRank(a,'cs15','cs2');
  await saveRank(a,'cs10','lol',400);await saveRank(a,'gold','minecraft',400);
  await saveRank(a,99,'lol',400);await saveRank(a,'__proto__','lol',400);
  await b.ask(rankURL(a),undefined,403);
  await b.ask(rankURL(a)+'/lol',{rank:'iron'},403,'PUT');
  assert.deepEqual((await a.ask(rankURL(a))).ranks,{lol:'gold',cs2:'cs15'});
  assert.deepEqual((await b.ask(rankURL(b))).ranks,{});
  await join(0,{...ranked,rank:'no-such-tier'},400);
  await join(0,{...ranked,sameRank:1},400);
  await join(0,{...ranked,rank:'',sameRank:true},400);
  await join(0,{game:'lol',rank:'gold'},400);
  const start=await join(0,ranked);
  assert.equal(start.rank,'gold');
  await saveRank(a,'diamond');
  assert.equal((await status(0)).rank,'gold');
  await saveRank(a,'');
  assert.deepEqual((await a.ask(rankURL(a))).ranks,{cs2:'cs15'});
  const room=await join(1,ranked);
  assert.equal(room.status,'found');
  assert.equal(room.opponent.rank,undefined);
  assert.equal(room.opponent.tier,undefined);
});
test('casual play ignores the saved rank and an unranked player can join immediately',async()=>{
  for(const opts of [{game:'lol',mode:'casual'},ranked]){
    const {players:[a,b],join}=await setup(2);
    await saveRank(a,'challenger');await saveRank(b,'iron');
    const start=await join(0,opts);
    assert.equal(start.rank,opts.mode==='casual'?undefined:'challenger');
    const peer=await join(1,opts.mode==='casual'?opts:{...opts,rank:''});
    assert.equal(peer.status,'found');assert.equal(peer.rank,undefined);
  }
});
test('competitive matching favors the nearest tier and widens only when both players have waited',async()=>{
  const {players,join}=await setup(3);
  await join(0,{...ranked,rank:'silver'});
  await join(1,{...ranked,rank:'plat'});
  // Silver and platinum are two tiers apart. Both can match gold.
  const room=await join(2,{...ranked,rank:'gold'});
  assert.equal(room.status,'found');
  assert([players[0].id,players[1].id].includes(room.opponent.id));
  const other=await setup(2);
  await other.join(0,{...ranked,rank:'silver'});
  assert.equal((await other.join(1,{...ranked,rank:'plat'})).status,'searching');
  other.waited(32000,0);
  assert.equal((await other.status(0)).status,'searching');
  other.waited(13000,1);
  assert.equal((await other.status(0)).status,'found');
  const far=await setup(2);
  await far.join(0,{...ranked,rank:'iron'});await far.join(1,{...ranked,rank:'diamond'});
  far.waited(31000,0);far.waited(16000,1);
  assert.equal((await far.status(0)).status,'searching');
  far.waited(31000,1);
  assert.equal((await far.status(1)).status,'found');
});
test('same-rank, region, voice and lane constraints survive widening, unranked players and a board claim',async()=>{
  const {players:[,b],join,status,waited}=await setup(3);
  await join(0,{...ranked,rank:'gold',listed:true,sameRank:true,region:'cn',sameMic:true,rules:{lane:'mid'}});
  await join(1,{...ranked,rank:'silver',region:'cn'});
  await join(2,{...ranked,rank:'gold',region:'asia'});
  for(let i=0;i<3;i++)waited(67000,i);
  for(let i=0;i<3;i++)assert.equal((await status(i)).status,'searching');
  await b.ask('/match/leave',{ticketId:b.ticketId});
  const [card]=(await b.ask('/match/board')).listings;
  assert.equal(card.sameRank,true);
  assert(!('rank' in card)&&!('tier' in card));
  const claim={...ranked,mic:true,listingId:card.id};
  for(const rank of ['silver',''])await b.ask('/match/board/join',{...claim,rank},409);
  await b.ask('/match/board/join',{...claim,rank:'gold',rules:{lane:'mid'}},409);
  await b.ask('/match/board/join',{...claim,rank:'gold',mic:false},409);
  await b.ask('/match/board/join',{...claim,rank:'gold'});
  assert.equal((await status(0)).opponent.id,b.id);
});
test('rank proximity wins before wait order, against equally eligible seats',async()=>{
  const {players,join,db}=await setup(3);
  await join(0,{...ranked,rank:'silver',region:'eu'});
  await join(1,{...ranked,rank:'gold',region:'cn'});
  db.prepare('UPDATE seats SET joined=joined-7000 WHERE player=?').run(players[0].id);
  const room=await join(2,{...ranked,rank:'gold',region:'any'});
  assert.equal(room.opponent.id,players[1].id);
});

test('deleting a player also removes private ranks without changing other players',async()=>{
  const {players:[a,b],db}=await setup(2);
  await saveRank(a,'gold');
  await saveRank(a,'cs15','cs2');
  await saveRank(b,'plat');
  await a.ask('/account',{confirm:a.id,password:a.login.password},200,'DELETE');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM duo_ranks WHERE player=?').get(a.id).n,0);
  assert.deepEqual((await b.ask(rankURL(b))).ranks,{lol:'plat'});
});
