import assert from 'node:assert/strict';
import {test} from 'node:test';
import {bindings} from './site-db.mjs';
import app from '../worker/app.mjs';

const root='https://wasd.example.test';
const uuid=()=>crypto.randomUUID();
function visitor(env, extra={}) {
  let cookie='';
  return {
    async ask(path, data, expected=200, method=data?'POST':'GET', headers={}) {
      const response=await app.fetch(new Request(root+'/api/1'+path,{
        method, headers:{Origin:root,'Content-Type':'application/json',cookie,...extra,...headers},
        body:data ? JSON.stringify(data):undefined,
      }),env);
      if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];
      const json=await response.json();
      assert.equal(response.status,expected,method+' '+path+' got '+response.status+' '+JSON.stringify(json.error));
      return json;
    },
    cookie:()=>cookie,
    async signup(name) {
      this.login={email:'test-'+uuid()+'@example.test',password:uuid()};
      this.id=(await this.ask('/session/signup',{name,...this.login})).id;
      return this;
    }
  };
}
test('new community is empty, signup and login use private revocable sessions',async()=>{
  const env=bindings(), a=visitor(env), guest=visitor(env);
  assert.equal((await a.ask('/session')).id,null);
  assert.deepEqual((await a.ask('/leaderboard')).leaderboard,[]);
  await guest.ask('/session/demo',{},404);
  await guest.ask('/auth/user',null,401);
  await guest.ask('/session/signup',{email:'ab@example.test',password:'easy',name:'A'},400);
  await a.signup('测试一号');
  const cookie=a.cookie();
  assert.match(cookie,/^__Host-wasd=[a-f0-9]{64}$/);
  const info=await a.ask('/auth/user');
  assert.equal(info.user.name,'测试一号');
  await guest.ask('/session/signup',{...a.login,name:'A'},409);
  await guest.ask('/session/login',{...a.login,password:'not valid'},401);
  await a.ask('/posts',{title:'Title',content:'Body'},403,'POST',{Origin:'https://somewhere-else.example.test'});
  await a.ask('/session/logout',{});
  await visitor(env,{cookie}).ask('/auth/user',null,401);
  assert.equal((await a.ask('/session/login',a.login)).id,a.id);
  const raw=JSON.stringify(env.DB.db.prepare('select * from players').all());
  for(const value of [a.login.email,a.login.password])assert(!raw.includes(value));
  const rank=JSON.stringify(await guest.ask('/leaderboard'));
  for(const field of ['email','password','login_key','site_identity'])assert(!rank.includes(field));
});
test('dispatch identities opt into a separate WASD profile with a chosen nickname',async()=>{
  const env=bindings();
  await visitor(env).ask('/session/claim',{name:'Visitor'},401);
  const signed=visitor(env,{'oai-authenticated-user-id':'opaque-user-id'});
  assert.equal((await signed.ask('/session')).id,null);
  const {id}=await signed.ask('/session/claim',{name:'玩家'});
  assert.equal((await signed.ask('/session')).id,id);
  assert.equal((await signed.ask('/auth/user')).user.name,'玩家');
  assert.equal((await visitor(env).ask('/session')).id,null);
});


const options=(game='lol',mode='casual')=>({game,mode,mic:true,ticketId:uuid()});
const status=(a,t)=>a.ask('/match/status?ticketId='+t.ticketId);
test('pairing respects game, mode and ticket, hides tags until both ready and isolates chat',async()=>{
  const env=bindings(), a=await visitor(env).signup('A'), b=await visitor(env).signup('B'), c=await visitor(env).signup('C');
  const x=options(), y=options(), z=options('lol','competitive');
  await visitor(env).ask('/match/join',x,401);
  assert.equal((await a.ask('/match/join',x)).status,'searching');
  await a.ask('/match/join',options(),409);
  assert.equal((await c.ask('/match/join',z)).status,'searching');
  const room=await b.ask('/match/join',y);
  assert.equal(room.status,'found'); assert.equal(room.opponent.id,a.id);
  assert.equal((await status(a,x)).matchId,room.matchId);
  assert.equal((await status(c,z)).status,'searching');
  const state={ticketId:x.ticketId,matchId:room.matchId};
  await a.ask('/match/ready',{...state,gameTag:'WASD#1'});
  const before=await status(b,y);
  assert.equal(before.opponent.ready,true);assert(!('gameTag' in before.opponent));
  const sent={...state,text:'一起出发',id:uuid()};
  await c.ask('/match/message',sent,409);
  await a.ask('/match/message',sent);await a.ask('/match/message',sent);
  const second=await b.ask('/match/ready',{ticketId:y.ticketId,matchId:room.matchId,gameTag:'WASD#2'});
  assert.equal(second.opponent.gameTag,'WASD#1');
  assert.equal(second.messages.length,1);assert.equal(second.messages[0].text,'一起出发');
  assert.equal((await status(a,x)).opponent.gameTag,'WASD#2');
  await a.ask('/match/leave',{ticketId:uuid()});
  assert.equal((await status(b,y)).status,'found');
  await a.ask('/match/leave',x);
  assert.equal((await status(b,y)).status,'idle');
  assert.equal(env.DB.db.prepare('select count(*) n from room_messages').get().n,0);
  await a.ask('/match/join',x,409);
});
test('parallel joins pair each player once, expiring both seats when one stops responding',async()=>{
  const env=bindings();
  const people=await Promise.all(Array.from({length:20},(_,i)=>visitor(env,{'oai-authenticated-user-id':'tester-'+i})));
  await Promise.all(people.map((p,i)=>p.ask('/session/claim',{name:'玩家 '+i})));
  const tickets=people.map(()=>options('cs2'));
  await Promise.all(people.map((p,i)=>p.ask('/match/join',tickets[i])));
  const matches=await Promise.all(people.map((p,i)=>status(p,tickets[i])));
  assert.equal(new Set(matches.map(m=>m.matchId)).size,10);
  assert.equal(new Set(matches.map(m=>m.opponent.id)).size,20);
  env.DB.db.prepare('UPDATE seats SET heartbeat=0 WHERE ticket=?').run(tickets[0].ticketId);
  assert.equal((await status(people[0],tickets[0])).status,'idle');
  const expired=env.DB.db.prepare('SELECT count(*) n FROM seats WHERE room=?').get(matches[0].matchId).n;
  assert.equal(expired,0);
  env.DB.db.exec('UPDATE seats SET deadline=1');
  assert.equal((await status(people[5],tickets[5])).status,'idle');
  assert.equal(env.DB.db.prepare('SELECT count(*) n FROM seats').get().n,0);
});


test('only friends can send private messages, viewing the thread marks its messages as read',async()=>{
  const env=bindings(), a=await visitor(env).signup('A'), b=await visitor(env).signup('B'), c=await visitor(env).signup('C');
  const payload={recipientId:b.id,id:uuid(),content:'仅限好友'};
  await a.ask('/messages/send',payload,403);
  await a.ask('/friends/add',{friendId:a.id},400);
  await a.ask('/friends/add',{friendId:uuid()},404);
  await a.ask('/friends/add',{friendId:b.id});
  assert.equal((await b.ask('/friends')).friends[0].id,a.id);
  await a.ask('/messages/send',payload);await a.ask('/messages/send',payload);
  await c.ask('/messages/'+b.id,null,403);
  assert.equal((await b.ask('/messages/conversations')).conversations[0].unreadCount,1);
  await c.ask('/friends/add',{friendId:b.id});
  await c.ask('/messages/send',{...payload,id:uuid()});
  const list=(await b.ask('/messages/'+a.id)).messages;
  assert.equal(list.length,1);assert.equal(list[0].content,payload.content);
  const inbox=(await b.ask('/messages/conversations')).conversations;
  assert.equal(inbox.find(m=>m.userId===a.id).unreadCount,0);
  assert.equal(inbox.find(m=>m.userId===c.id).unreadCount,1);
  assert.equal((await b.ask('/updates')).unread,1);
  await b.ask('/friends/'+a.id,null,200,'DELETE');
  await a.ask('/messages/'+b.id,null,403);
});
test('profile and library changes are scoped to the session, player can close their own account',async()=>{
  const env=bindings(), a=await visitor(env).signup('A'), b=await visitor(env).signup('B');
  const path='/users/'+a.id;
  const data={name:'风笛',avatar:'wasd:2',bio:'晚上',gamePreferences:['lol']};
  await b.ask(path+'/profile',data,403,'PUT');
  await a.ask(path+'/profile',data,200,'PUT');
  assert.equal((await a.ask('/auth/user')).user.name,'风笛');
  const {gamePreferences}=await a.ask(path+'/game-preferences',{gameId:'valorant'});
  assert.deepEqual(gamePreferences,['lol','valorant']);
  const item={gameId:'lol',gameName:'英雄联盟',status:'playing',playTime:2};
  await a.ask(path+'/games',item);
  await a.ask(path+'/games/lol',{...item,playTime:200},200,'PUT');
  assert.equal((await a.ask(path+'/games')).games[0].playTime,200);
  await b.ask(path+'/games',null,403);
  await b.ask('/account',{confirm:a.id,password:b.login.password},400,'DELETE');
  await a.ask('/account',{confirm:a.id,password:a.login.password},200,'DELETE');
  await a.ask('/auth/user',null,401);
  assert.equal((await b.ask('/leaderboard')).leaderboard.length,1);
});


test('forum activity remains consistent across players and authors control deletion',async()=>{
  const env=bindings(), a=await visitor(env).signup('A'), b=await visitor(env).signup('B'), guest=visitor(env);
  assert.deepEqual((await guest.ask('/posts')).posts,[]);
  const body={title:'周五一起玩吗',content:'找一个双排搭子',type:'team',tags:['lol']};
  await guest.ask('/posts',body,401);
  const post=(await a.ask('/posts',body)).post;
  const key='/posts/'+encodeURIComponent(post.id);
  const note=await b.ask(key+'/comments',{content:'我来！'});
  await b.ask(key+'/like',{});
  await b.ask(key+'/reactions',{emoji:'🔥'});
  assert.equal((await a.ask(key+'/reactions')).reactions['🔥'].count,1);
  await b.ask(key+'/reactions',{emoji:'🔥'});
  assert(!((await b.ask(key+'/reactions')).reactions['🔥']?.count));
  const opened=(await b.ask('/posts')).posts[0];
  assert.equal(opened.likes,1);assert.equal(opened.comments,1);
  assert.deepEqual(opened.likedBy,[b.id]);assert.equal(opened.author.name,'A');
  assert.equal((await guest.ask(key+'/comments')).comments[0].author.name,'B');
  await b.ask('/bookmarks/'+encodeURIComponent(post.id),{});
  assert.equal((await b.ask('/bookmarks')).bookmarks.length,1);
  assert.equal((await a.ask('/bookmarks')).bookmarks.length,0);
  assert.equal((await a.ask('/notifications')).notifications.length,2);
  await a.ask('/notifications/read-all',{});
  assert((await a.ask('/notifications')).notifications.every(n=>n.read));
  assert.equal((await b.ask(key+'/dislike',{})).likes,0);
  await b.ask(key,null,403,'DELETE');
  await b.ask('/comments/'+encodeURIComponent(note.comment.id),null,200,'DELETE');
  await a.ask(key,null,200,'DELETE');
  assert.equal((await b.ask('/bookmarks')).bookmarks.length,0);
  assert.equal((await guest.ask('/posts')).posts.length,0);
});
test('an event has a hard enrollment limit and cancellation notifies attendees',async()=>{
  const env=bindings(), a=await visitor(env).signup('A'), b=await visitor(env).signup('B'), c=await visitor(env).signup('C');
  const event=(await a.ask('/events',{title:'周末双排',game:'英雄联盟',type:'casual',
    startDate:new Date(Date.now()+3600000).toISOString(),endDate:new Date(Date.now()+7200000).toISOString(),
    description:'欢迎参与',maxParticipants:2})).event;
  const path='/events/'+encodeURIComponent(event.id);
  await b.ask(path+'/join',{});await c.ask(path+'/join',{},409);
  assert.equal((await a.ask('/events')).events[0].participants.length,2);
  await b.ask(path+'/leave',{});await c.ask(path+'/join',{});
  await b.ask(path+'/cancel',{},403);await a.ask(path+'/cancel',{});
  assert.equal((await b.ask('/events')).events[0].status,'cancelled');
  assert.equal((await c.ask('/notifications')).notifications[0].type,'cancel');
});


test('uploads are authenticated, checked, stored separately and removed with the test account',async()=>{
  const env=bindings(), a=await visitor(env).signup('A'), b=await visitor(env).signup('B');
  const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const path='/upload/post-image';
  await visitor(env).ask(path,{image},401);
  await a.ask(path,{image:'data:image/png;base64,'+btoa('not a valid picture')},400);
  const {url}=await a.ask(path,{image});
  const data={title:'我的贴图',content:'图片',images:[url]};
  await b.ask('/posts',data,403);
  await a.ask('/posts',data);
  const get=()=>app.fetch(new Request(root+url),env);
  const result=await get();assert.equal(result.status,200);
  assert.equal(result.headers.get('content-type'),'image/png');
  await a.ask('/account',{confirm:a.id,password:a.login.password},200,'DELETE');
  assert.equal((await get()).status,404);
});
