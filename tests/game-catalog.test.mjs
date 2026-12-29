import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bindings} from './site-db.mjs';
import {visitor,uuid} from './visitor.mjs';
import {gameId,gameKey} from '../worker/game-key.mjs';
import {rulesFor} from '../worker/game-rules.mjs';
import {validRank,rankCode} from '../worker/duo-ranks.mjs';
import ranks from '../src/utils/ranks.json' with {type:'json'};
import games from '../src/utils/catalog.json' with {type:'json'};
import fields from '../src/utils/fields.json' with {type:'json'};
test('optional rank scales are ordered, localized and scoped to the matching catalog',()=>{
  assert.equal(Object.keys(ranks.games).length,17);
  for(const [id,scale] of Object.entries(ranks.games)){
    assert(games.some(g=>g.id===id));
    assert(scale.length>1&&scale.length<=64);
    assert.equal(new Set(scale).size,scale.length);
    assert(validRank(id,''));
    for(const [i,code] of scale.entries()){
      assert(validRank(id,code));
      assert.equal(rankCode(id,i+1),code);
      assert(ranks.labels[code]?.[0]);
      if(id!=='cs2')assert(ranks.labels[code]?.[1]);
    }
  }
  for(const g of games.filter(g=>!Object.hasOwn(ranks.games,g.id)))assert(!validRank(g.id,'gold'));
  assert(!validRank('toString','gold'));
});
const setup=async(n=3)=>{
  const env=bindings();
  const players=await Promise.all(Array.from({length:n},(_,i)=>visitor(env).signup('Player '+i)));
  return {players,env,db:env.DB.db};
};
const opts={game:'delta',mic:true,mode:'casual'};
const join=(who,rules,other={},status=200)=>who.ask('/match/join',{...opts,ticketId:uuid(),rules,...other},status);

test('all catalog aliases and original localized titles resolve in SQL, library and post records',async()=>{
  const {db,players:[a]}=await setup(1);
  const sql=db.prepare('SELECT '+gameKey('name')+' AS game FROM (SELECT ? AS name)');
  assert.equal(games.length,24);
  for(const g of games){
    for(const name of [g.id,g.title,g.en,g.tw,...g.aliases]){
      assert.equal(gameId(name),g.id,name);assert.equal(sql.get(name).game,g.id,name);
    }
    for (const key of g.rules)assert(fields[key]?.options);
    assert.equal(rulesFor(g.id), '{}');
    await a.ask('/users/'+a.id+'/games',{gameId:g.id,gameName:g.title,status:'playing',playTime:1});
  }
  assert.equal((await a.ask('/users/'+a.id+'/games')).games.length,24);
});

test('hard game choices survive widening, require valid values, and pair complementary lanes',async()=>{
  const {players:[a,b,c,d,e],db}=await setup(5);
  await join(a,{map:'dam'},{},400);
  await join(a,{operation:'warfare',map:'dam'},{},400);
  await join(a,{platform:'phone',operation:'extraction',map:'dam',channel:'qq'},{},400);
  await join(a,{platform:'phone',operation:'extraction',map:'dam'});
  await join(b,{platform:'pc',operation:'extraction',map:'dam'});
  await join(c,{platform:'phone',operation:'extraction',map:'layali'});
  db.exec('UPDATE seats SET joined=joined-150000');
  const game=await join(d,{platform:'phone',operation:'extraction',map:'layali'});
  assert.equal(game.opponent.id,c.id);assert.equal(game.opponent.rules.map,'layali');
  assert.equal((await join(e,{platform:'phone'})).opponent.id,a.id);
  const {players:team}=await setup(4);
  for(const [i,channel,lane] of [[0,'qq','mid'],[1,'wechat','mid'],[2,'qq','mid'],[3,'wechat','top']]){
    const res=await join(team[i],{channel,lane},{game:'honor'});
    if(i===3)assert.equal(res.opponent.id,team[1].id);else assert.equal(res.status,'searching');
  }
});
test('guest cannot see activity. Private queue and private squads stay out of counts. Direct claims check maps',async()=>{
  const {players:[a,b,c],env}=await setup();
  await visitor(env).ask('/games/active',null,401);
  await a.ask('/squads/enter',{...opts,action:'create',capacity:3,hidden:true});
  const rules={operation:'extraction',map:'dam'};
  const seat=await join(b,rules);
  const active=()=>c.ask('/games/active');
  assert.deepEqual(await active(),{duos:[],squads:[]});
  await b.ask('/match/listing',{listed:true,ticketId:seat.ticketId});
  assert.deepEqual((await active()).duos,[{game:'delta',n:1}]);
  const [item]=(await c.ask('/match/board')).listings;
  assert.deepEqual(item.rules,rules);
  const data={...opts,listingId:item.id};
  await c.ask('/match/board/join',{...data,rules:{...rules,map:'layali'}},409);
  await c.ask('/match/board/join',{...data,rules});
  assert.deepEqual((await active()).duos,[]);
});

test('two-person squad counts two seats, not three, respects progress and only shares tags after both ready',async()=>{
  const {players:[a,b,c,d]}=await setup(4);
  const data={...opts,game:'itt',capacity:2,action:'quick',rules:{platform:'pc',chapter:'garden'}};
  await a.ask('/squads/enter',{...data,capacity:3},400);
  const {id}=await a.ask('/squads/enter',data);
  assert.notEqual((await b.ask('/squads/enter',{...data,rules:{chapter:'snow'}})).id,id);
  const [{squads},{rooms}]=await Promise.all([c.ask('/games/active'),c.ask('/squads?capacity=2')]);
  assert.equal(squads[0].n,2);assert.equal(rooms[0].capacity,2);
  assert.deepEqual(rooms.find(r=>r.id===id).rules,data.rules);
  const take={action:'join',room:id,mic:true};
  const [x,y]=await Promise.all([c.ask('/squads/enter',take),d.ask('/squads/enter',take,409)]);
  assert.equal(x.id,id);assert.equal(y.error,409);
  const read=async()=>(await c.ask('/squads/room',{room:id})).room;
  const room=await read();
  const ready={room:id,action:'ready',version:room.version,ready:true};
  await a.ask('/squads/update',{...ready,gameTag:'A'});
  assert.equal((await read()).players[0].gameTag,undefined);
  await c.ask('/squads/update',{...ready,gameTag:'C'});
  assert.deepEqual((await read()).players.map(p=>p.gameTag),['A','C']);
});
test('wish counts are unique per account. Already supported games, duplicate spelling and blocked votes are excluded',async()=>{
  const {players:[a,b]}=await setup(2);
  const vote=(p,title,support=true,status=200)=>p.ask('/games/wishes',{title,support},status);
  await vote(a,'三角洲行动',true,409);
  await vote(a,'Overcooked 2',true,409);
  await vote(a,'Team Fortress 2');
  await vote(a,'teamfortress2',true,409);
  await vote(b,'Team Fortress   2');
  const list=async()=>(await a.ask('/games/wishes')).wishes;
  assert.deepEqual(await list(),[{title:'Team Fortress 2',votes:2,mine:1}]);
  await a.ask('/blocks',{peer:b.id});
  assert.equal((await list())[0].votes,1);
  await vote(a,'teamfortress2',false);
  assert.deepEqual(await list(),[]);
});

test('Java matches only compatible editions and PC. A squad cannot submit a second contradictory team size',async()=>{
  const {players:[a,b,c]}=await setup();
  assert.equal((await join(a,{edition:'java'},{game:'minecraft'})).rules.platform,'pc');
  assert.equal((await join(b,{platform:'phone'},{game:'minecraft'})).status,'searching');
  assert.equal((await join(c,{edition:'java',platform:'pc'},{game:'minecraft'})).opponent.id,a.id);
  assert.throws(()=>rulesFor('minecraft',{platform:'phone',edition:'java'}));
  const {players:[d]}=await setup(1);
  await d.ask('/squads/enter',{...opts,game:'naraka',action:'create',capacity:3,rules:{naraka:'pair'}},400);
});

test('the eight additions carry real platform, mode and capacity constraints',async()=>{
  const {players:[a,b,c]}=await setup(3);
  for(const [game,options] of Object.entries({
    siege:{siege:'ranked'},fortnite:{fort:'zero'},spatula:{chess:'duo',channel:'qq'},rift:{lane:'top',rank:'emerald'},
    eggy:{egg:'classic'},cook:{kitchen:'stars'},pal:{base:'new',pal:'boss'},stardew:{farm:'first',farmplay:'mines'}
  })){
    assert.deepEqual(JSON.parse(rulesFor(game,options)),options);
    assert.throws(()=>rulesFor(game,{platform:'invalid'}));
  }
  await join(a,{kitchen:'stars'},{game:'cook'});
  await join(b,{kitchen:'story'},{game:'cook'});
  assert.equal((await join(c,{kitchen:'stars'},{game:'cook'})).opponent.id,a.id);
  assert.throws(()=>rulesFor('rift',{platform:'pc'}));
  await b.ask('/squads/enter',{...opts,game:'spatula',action:'create',capacity:3},400);
});
