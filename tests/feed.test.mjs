import assert from 'node:assert/strict';
import {test} from 'node:test';
import {bindings} from './site-db.mjs';
import {visitor,uuid} from './visitor.mjs';
import {interestProfile} from '../worker/feed-interest.mjs';

const endpoint='/forum/interests',signals='/forum/signals',hidden='/forum/hidden';
const setup=async()=>{
  const env=bindings(),[a,b,c]=await Promise.all(['春风','蓝鲸','千羽'].map(name=>visitor(env).signup(name)));
  return {env,db:env.DB.db,a,b,c,guest:visitor(env)};
};
const write=async(p,game,extra={})=>(await p.ask('/posts',{gameName:game,content:game+' 测试',...extra})).post;
const settings=(a,patch={},status=200)=>a.ask(endpoint,{owner:a.id,revision:0,enabled:true,choices:{},...patch},status,'PUT');
const learn=(a,game,kind,revision=0)=>a.ask(signals,{owner:a.id,revision,game,kind});
const dismiss=(a,post,hide=true,revision=0,status=200)=>a.ask(hidden,{owner:a.id,post,hide,revision},status,'PUT');
const recommended=async(a,query='')=>(await a.ask('/posts?order=recommended'+query)).posts;
const list=posts=>posts.map(p=>p.id);
const profile=async(p)=>(await p.ask(endpoint)).interests;
const day=86400000;

test('signals are account-bound and limited to game IDs, with no free-form text, author or visit log',async()=>{
  const {a,b,guest,db}=await setup();
  await guest.ask(endpoint,null,401);
  await guest.ask(signals,{},401);
  await guest.ask(hidden,{},401,'PUT');
  await guest.ask(endpoint,{},401,'PUT');
  const base={owner:a.id,game:'lol',kind:'read',revision:0};
  for(const patch of [{kind:'match'},{game:'private text'},{query:'do not log me'},{revision:-1},{kind:'message'}]){
    await a.ask(signals,{...base,...patch},400);
  }
  await b.ask(signals,base,409);
  await settings(b,{owner:a.id},409);
  await settings(a,{choices:{notagame:1}},400);
  await settings(a,{choices:{lol:2}},400);
  await settings(a,{choices:{'type/guide':1}},400);
  await settings(a,{enabled:1},400);
  for(const kind of ['hub','read','search','read','read'])await learn(a,'lol',kind);
  const rows=db.prepare('SELECT * FROM feed_signals').all();
  assert.equal(rows.length,3);
  assert.deepEqual(Object.keys(rows[0]),['player','game','kind','day','observed']);
  assert.deepEqual(await profile(a),[{game:'lol',reason:'hub'}]);
  assert.deepEqual(await profile(b),[]);
  assert(!JSON.stringify(await b.ask('/players/'+a.id)).includes('interests'));
});

test('playing, wishlist, completed, dropped, favorite, explicit choices and real activity carry different influence',async()=>{
  const {a,b,c,env,db}=await setup();
  for(const [gameId,status] of [['apex','completed'],['lol','playing'],['cs2','dropped'],['genshin','wishlist']])
    await a.ask('/users/'+a.id+'/games',{gameId,gameName:gameId,status});
  await a.ask('/users/'+a.id+'/game-preferences',{gameId:'valorant'});
  assert.deepEqual((await profile(a)).map(r=>r.game),['valorant','lol','genshin','apex']);
  const p=await write(b,'CS2'),q=await write(c,'英雄联盟');
  assert.equal((await recommended(a))[0].id,q.id);
  await a.ask('/posts/'+p.id+'/like',{});
  await a.ask('/bookmarks/'+p.id,{});
  assert.deepEqual(list(await recommended(a,'&saved=1')),[p.id]);
  assert.deepEqual(list(await recommended(c,'&saved=1')),[]);
  await a.ask('/posts/'+p.id+'/comments',{content:'一起玩吗？'});
  const ticket={game:'cs2',mode:'casual',ticketId:uuid(),mic:true};
  await a.ask('/match/join',ticket);
  await a.ask('/match/join',ticket);
  await a.ask('/match/leave',{ticketId:ticket.ticketId});
  assert.deepEqual(db.prepare('SELECT kind FROM feed_signals WHERE player=? ORDER BY kind').all(a.id).map(r=>r.kind),
    ['like','match','reply','save']);
  assert.equal((await profile(a))[0].reason,'match');
  const picks=await recommended(a);
  assert.equal(picks[0].id,p.id);
  assert.equal(picks[0].reason,'match');
  const future=await interestProfile(env.DB,a.id,Date.now()+14*day);
  assert.equal(future.scores.find(g=>g.game==='cs2').points,11);
  assert(!(await interestProfile(env.DB,a.id,Date.now()+30*day)).scores.some(g=>g.game==='cs2'));
  await settings(a,{choices:{cs2:-1,lol:1}});
  const manual=await recommended(a);
  assert.deepEqual(manual.map(p=>p.reason),['chosen','less']);
  await settings(a,{revision:1,enabled:false,choices:{}});
  assert.equal(db.prepare('SELECT count(*) n FROM feed_signals WHERE player=?').get(a.id).n,0);
  assert.deepEqual(await profile(a),[]);
  await a.ask('/match/join',{...ticket,ticketId:uuid()});
  await a.ask('/posts/'+q.id+'/like',{});
  await learn(a,'apex','search',2);
  assert.equal(db.prepare('SELECT count(*) n FROM feed_signals WHERE player=?').get(a.id).n,0);
  assert(!(await recommended(a)).some(p=>['favorite','playing','like','match','following'].includes(p.reason)));
  await settings(a,{revision:2});
  await learn(a,'cs2','read',0);
  assert(!(await profile(a)).some(p=>p.game==='cs2'));
  assert((await profile(a)).some(p=>p.game==='lol'));
});

test('a private dismissal affects only For You, undo works and delayed writes cannot repopulate reset interests',async()=>{
  const {a,b,c,db,guest}=await setup();
  const p=await write(b,'CS2'),q=await write(c,'');
  await learn(a,'lol','hub');
  await dismiss(a,p.id);
  assert.deepEqual(list(await recommended(a)),[q.id]);
  assert.equal((await a.ask(endpoint)).hidden,1);
  for(const actor of [a,c,guest]){
    const page=await actor.ask('/posts?order=latest');
    assert(page.posts.some(row=>row.id===p.id));
    assert(page.posts.every(row=>!('reason' in row)));
  }
  assert((await recommended(c)).some(row=>row.id===p.id));
  await dismiss(a,p.id,false);
  assert.equal((await recommended(a)).length,2);
  await dismiss(a,p.id);
  await settings(a,{choices:{'type/discussion':-1}});
  assert.equal((await recommended(a))[0].reason,'less');
  await settings(a,{reset:true},409);
  assert.equal((await a.ask(endpoint)).hidden,1);
  assert.equal((await profile(a)).length,1);
  const cleared=await settings(a,{reset:true,revision:1});
  assert.deepEqual(cleared,{owner:a.id,enabled:true,choices:{},revision:2,interests:[],hidden:0});
  await dismiss(a,p.id,true,1,409);
  await learn(a,'lol','read',1);
  assert.equal(db.prepare('SELECT count(*) n FROM feed_signals').get().n,0);
  assert.equal((await recommended(a)).length,2);
  await a.ask('/blocks',{peer:b.id});
  assert.deepEqual(list(await recommended(a)),[q.id]);
  await dismiss(a,p.id,true,2,409);
});

test('a recommendation cursor keeps a stable cutoff across learning and publication, with room for other games',async()=>{
  const {a,b,c,db}=await setup();
  await settings(a,{choices:{lol:1}});
  const games=['英雄联盟','英雄联盟','英雄联盟','英雄联盟','CS2','王者荣耀','Apex','原神','无畏契约','OW2'];
  const now=Date.now()-60000;
  for(const [i,game] of games.entries()){
    const item=await write(i<4?b:i<7?c:a,game);
    db.prepare('UPDATE posts SET created=? WHERE id=?').run(now-i*2000,item.id);
  }
  const original=await recommended(a,'&limit=24');
  assert(original.slice(0,4).some(p=>p.gameName!=='英雄联盟'));
  const path='/posts?order=recommended&limit=2';
  let page=await a.ask(path),ids=list(page.posts);
  // Cross the first page's cutoff even on a fast millisecond clock.
  while(Date.now()<=page.asOf)await new Promise(done=>setTimeout(done,2));
  const added=await write(b,'CS2');
  await learn(a,'genshin','read',1);
  assert.deepEqual(list(await recommended(a,'&limit=24&asOf='+page.asOf)),list(original));
  for(let i=0;i<7&&page.next;i++){
    page=await a.ask(path+'&cursor='+encodeURIComponent(page.next));
    ids.push(...list(page.posts));
  }
  assert.equal(page.next,null);
  assert.deepEqual(ids,list(original));
  assert.equal((await a.ask('/posts?order=latest')).posts[0].id,added.id);
  assert((await recommended(a,'&limit=24')).some(p=>p.id===added.id));
});

test('public discovery uses fresh and popular posts, newest is strictly chronological and follows never mix in strangers',async()=>{
  const {a,b,c,db,guest}=await setup();
  const first=await write(b,'CS2'),second=await write(c,'原神');
  const now=Date.now();
  db.prepare('UPDATE posts SET created=?,pinned_until=? WHERE id=?').run(now-86400000,now+86400000,first.id);
  assert.deepEqual(list((await guest.ask('/posts?order=latest')).posts),[second.id,first.id]);
  assert.equal((await guest.ask('/posts?order=discover')).posts[0].reason,'pinned');
  await a.ask('/connections/'+c.id,{},200,'PUT');
  assert.deepEqual(list((await a.ask('/posts?following=1&order=latest')).posts),[second.id]);
  assert.equal((await recommended(a))[1].reason,'following');
  await settings(a,{enabled:false});
  assert.equal((await recommended(a))[1].reason,'fresh');
});

test('recent friends get one early slot each only in unfiltered personalized suggestions',async()=>{
  const {db,a,b,c}=await setup();
  const [one,two]=[a.id,b.id].sort();
  db.prepare('INSERT INTO friends VALUES(?,?,?)').run(one,two,Date.now());
  const old=await write(b,'CS2'),friend=await write(b,'CS2'),fresh=await write(c,'英雄联盟');
  const now=Date.now();
  const move=(post,h)=>db.prepare('UPDATE posts SET created=? WHERE id=?').run(now-h*3600000,post.id);
  move(old,48);move(friend,24);move(fresh,0);
  assert.deepEqual(list(await recommended(a)),[friend.id,fresh.id,old.id]);
  assert.equal((await recommended(a))[0].reason,'friend');
  assert.equal((await a.ask('/posts?order=latest')).posts[0].id,fresh.id);
  assert.equal((await recommended(a,'&category=discussion'))[0].id,fresh.id);
  move(old,78);move(friend,76);
  assert.equal((await recommended(a))[0].id,fresh.id);
  move(friend,24);
  await settings(a,{choices:{cs2:-1}});
  assert.equal((await recommended(a))[0].id,fresh.id);
  await settings(a,{revision:1,enabled:false});
  assert.equal((await recommended(a))[0].id,fresh.id);
});
