import assert from 'node:assert/strict';
import {test} from 'node:test';
import {bindings} from './site-db.mjs';
import {visitor} from './visitor.mjs';
import {dayOf,periodStart,startOf,dayMs} from '../worker/progression.mjs';

const setup=async()=>{
  const env=bindings();
  const [a,b]=await Promise.all(['Orchid','Sky'].map(name=>visitor(env).signup(name)));
  const day=(await a.ask('/growth')).day;
  return {a,b,db:env.DB.db,guest:visitor(env),day,claim:(action,extra={},status=200)=>a.ask('/growth/claim',{day,action,...extra},status)};
};
const post=async p=>(await p.ask('/posts',{title:'首发',content:'一起玩吧'})).post.id;

test('UTC+8 days, Monday weeks and calendar months resolve across year boundaries',()=>{
  const stamp=Date.parse('2025-12-31T16:00:00Z');
  assert.equal(startOf(dayOf(stamp)),stamp);
  assert.equal(startOf(dayOf(stamp-1)),stamp-dayMs);
  assert.equal(periodStart('week',stamp),stamp-3*dayMs);
  assert.equal(periodStart('month',stamp),stamp);
  assert.equal(periodStart('month',stamp-1),stamp-31*dayMs);
  assert.equal(periodStart('week',stamp+4*dayMs),stamp+4*dayMs);
});

test('concurrent check-ins, skipped dates, stale client and private streaks',async()=>{
  const {a,guest,db,day,claim}=await setup();
  await guest.ask('/growth',null,401);
  await guest.ask('/growth/claim',{action:'checkin',day},401);
  await claim('checkin',{day:day+1},409);
  await claim('bonus',{},400);
  const results=await Promise.all(Array.from({length:5},()=>claim('checkin',{xp:999})));
  assert.equal(results.reduce((sum,p)=>sum+p.granted,0),10);
  const me=await a.ask('/growth');
  assert.equal(me.experience,10);
  assert.deepEqual(me.attendance.days,[false,false,false,false,false,false,true]);
  for(let n=1;n<=6;n++){
    db.prepare('UPDATE player_progress SET last_day=last_day-1').run();
    const active=await claim('checkin');
    assert.equal(active.attendance.streak,n+1);
    assert.equal(active.attendance.best,n+1);
  }
  const current=await claim('checkin');
  assert.equal(current.bonus,70);
  assert(current.attendance.days.every(Boolean));
  assert(current.badges.find(b=>b.id==='regular').unlocked);
  db.prepare('UPDATE player_progress SET last_day=last_day-2').run();
  assert.equal((await a.ask('/growth')).attendance.streak,0);
  const next=await claim('checkin');
  assert.equal(next.attendance.best,7);
  assert.equal(next.attendance.streak,1);
  assert.deepEqual(next.attendance.days,[true,true,true,true,true,false,true]);
  const profile=(await guest.ask('/players/'+a.id)).player;
  assert.equal(profile.experience,80);
  assert.equal(profile.score,0);
  assert.equal(profile.checkins,undefined);
  assert.equal(profile.best,undefined);
});

test('four awards require real current-day actions. Retries, changes and loss of eligibility cannot mint additional rewards',async()=>{
  const {a,b,claim,db}=await setup();
  for(const task of ['save','reply','post','event'])assert.equal((await claim(task)).granted,0);
  const mine=await post(a),theirs=await post(b);
  await a.ask('/bookmarks/'+mine,{});
  await a.ask('/posts/'+mine+'/comments',{content:'自己回复'});
  assert.equal((await claim('save')).granted,0);
  assert.equal((await claim('reply')).granted,0);
  await a.ask('/bookmarks/'+theirs,{});
  await a.ask('/posts/'+theirs+'/comments',{content:'队友你好'});
  const event=(await b.ask('/events',{title:'周末活动',game:'英雄联盟',type:'casual',
    startDate:new Date(Date.now()+3600000).toISOString(),endDate:new Date(Date.now()+7200000).toISOString(),
    description:'欢迎参与',maxParticipants:2})).event;
  await a.ask('/events/'+event.id+'/join',{});
  const before=await a.ask('/growth');
  assert(before.tasks.every(t=>t.ready&&!t.claimed));
  for(const task of before.tasks){
    const results=await Promise.all([claim(task.id),claim(task.id)]);
    assert.equal(results[0].granted+results[1].granted,task.xp);
  }
  await a.ask('/bookmarks/'+theirs,{});
  await a.ask('/bookmarks/'+theirs,{});
  assert.equal((await claim('save')).granted,0);
  assert.equal((await claim('checkin')).bonus,45);
  const row=db.prepare('SELECT * FROM player_progress WHERE player=?').get(a.id);
  assert.equal(row.completed,4);
  assert.equal(row.reward_bits,15);
  db.prepare('UPDATE player_progress SET reward_day=reward_day-1').run();
  db.prepare('UPDATE posts SET created=1').run();
  assert.equal((await claim('post')).granted,0);
  const tomorrow=await claim('event');
  assert.deepEqual(tomorrow.tasks.filter(t=>t.claimed).map(t=>t.id),['event']);
  assert.equal(tomorrow.bonus,55);
  await a.ask('/events/'+event.id+'/leave',{});
  assert(!(await a.ask('/growth')).tasks.find(t=>t.id==='event').ready);
  assert.equal((await b.ask('/growth')).bonus,0);
});

test('only assigned and still-earned titles are public. Leaderboards exclude self likes and separate time ranges and blocks',async()=>{
  const {a,b,guest,db}=await setup();
  const title=(value,status=200)=>a.ask('/growth/title',{title:value},status,'PUT');
  await title('debut',409);
  const key=await post(a);
  await title('debut');
  await title('admin',409);
  await a.ask('/posts/'+key+'/like',{});
  await b.ask('/posts/'+key+'/like',{});
  await b.ask('/posts/'+key+'/comments',{content:'很棒'});
  const leader=async period=>(await guest.ask('/leaderboard?period='+period)).leaderboard;
  for(const period of ['all','week','month']){
    const [first,second]=await leader(period);
    assert.equal(first.id,a.id);
    assert.equal(first.title,'debut');
    assert.equal(first.stats.likesReceived,1);
    assert.equal(first.score,15);
    assert.equal(second.score,3);
  }
  await guest.ask('/leaderboard?period=invalid',null,400);
  await guest.ask('/leaderboard?scope=invalid',null,400);
  await guest.ask('/leaderboard?scope=friends',null,401);
  const friends=async(p,period='all')=>(await p.ask('/leaderboard?scope=friends&period='+period)).leaderboard.map(x=>x.id);
  assert.deepEqual(await friends(b),[b.id]);
  const {requestId}=await a.ask('/friends/add',{friendId:b.id});
  assert.deepEqual(await friends(a),[a.id]);
  await b.ask('/friends/requests/'+requestId,{action:'accept'});
  for(const p of [a,b])assert.deepEqual(await friends(p,'week'),[a.id,b.id]);
  db.prepare('UPDATE posts SET created=1').run();
  assert.equal((await leader('all')).length,2);
  assert.deepEqual((await leader('week')).map(p=>p.id),[b.id]);
  assert.deepEqual((await leader('month')).map(p=>p.id),[b.id]);
  await b.ask('/blocks',{peer:a.id});
  assert.deepEqual(await friends(b),[b.id]);
  assert(!(await b.ask('/leaderboard')).leaderboard.some(p=>p.id===a.id));
  await b.ask('/players/'+a.id,null,404);
  await a.ask('/posts/'+key,null,200,'DELETE');
  assert.equal((await a.ask('/growth')).title,'');
  assert(!(await guest.ask('/players/'+a.id)).player.title);
});
