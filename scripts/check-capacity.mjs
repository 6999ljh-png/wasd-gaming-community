// A fixed, local-only workload. No live player, outbound request or site URL option.
// Run npm run build, install deploy dependencies, then npm run check:capacity.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Miniflare,convertV4MiniflareOptions } from '../deploy/node_modules/miniflare/dist/src/index.js';
import { migrations,planOf } from '../deploy/migrations.mjs';
import { migrate } from '../worker/managed-db.mjs';
import { backfillNumbers } from '../worker/wasd-numbers.mjs';
import { indexHistory } from '../worker/post-search.mjs';
import { hash,id,games } from '../worker/db.mjs';
import { site } from '../worker/release-format.mjs';

const {release}=JSON.parse(await readFile('dist/frontend.json','utf8'));
const publisherRequests=new Map();
const mf=new Miniflare(convertV4MiniflareOptions({cf:false,workers:[{
  name:'app',modules:true,scriptPath:'dist/api.mjs',compatibilityDate:'2026-06-01',
  d1Databases:{DB:'00000000-0000-4000-8000-000000000001'},kvNamespaces:{IMAGES:'f'.repeat(32)},
  bindings:{WASD_SLOT:'a',WASD_RELEASE:JSON.stringify(release)},
  outboundService:req=>{
    publisherRequests.set(req.url,(publisherRequests.get(req.url)||0)+1);
    return new Response(null,{status:503});
  }
}]}));
const players=Array.from({length:256},(_,i)=>({id:id(),n:i,raw:(id()+id()).replaceAll('-',''),ticketId:id()}));
const posts=1200,concurrency=64;
const byId=new Map(players.map(p=>[p.id,p]));
async function seed(db) {
  await migrate(db,planOf(await migrations()));
  const now=Date.now(),sql=(q,...args)=>db.prepare(q).bind(...args),batch=[];
  for(const p of players){
    batch.push(sql(`INSERT INTO players(id,login_key,password_hash,name,avatar,created,seen,password_enabled)
      VALUES(?,?,'disabled',?,'',?,?,0)`,p.id,id(),'本地玩家'+p.n,now,now));
    batch.push(sql(`INSERT INTO sessions(token_hash,player,expires,started,public_id,device)
      VALUES(?,?,?,?,?,'local')`,await hash(p.raw),p.id,now+3600000,now,id()));
  }
  for(let i=0;i<posts;i++){
    batch.push(sql(`INSERT INTO posts(id,author,category,game,title,content,images,tags,video,created)
      VALUES(?,?,?,'CS2',?,?,'[]','[]','',?)`,'post:'+id(),players[i%players.length].id,
      i%2?'team':'discussion','本地测试'+i,i%10?'晚点一起开黑':'双排练习组',now-i));
  }
  for(let i=0;i<batch.length;i+=50)await db.batch(batch.slice(i,i+50));
  await indexHistory(db);
  await backfillNumbers(db);
  assert.equal(await db.prepare('SELECT count(DISTINCT number) n FROM wasd_numbers WHERE player IS NOT NULL').first('n'),players.length);
}

let total=0;
async function request(p,path,body,method=body?'POST':'GET'){
  const headers={origin:site,cookie:'__Host-wasd='+p.raw,'content-type':'application/json'};
  // dispatchFetch routes the WebAuthn origin to the in-memory workerd instance.
  const res=await mf.dispatchFetch(site+'/api/1'+path,{headers,method,
    body:body?JSON.stringify(body):undefined});
  const data=await res.json();
  assert.equal(res.status,200,path.split('?')[0]);
  total++;
  return data;
}

async function measure(name,clients,task) {
  const start=performance.now(),times=[],before=total;
  let cursor=0;
  const workers=Array.from({length:concurrency},async()=>{
    while(cursor<clients.length) {
      const i=cursor++,t=performance.now();
      await task(clients[i],i);
      times.push(performance.now()-t);
    }
  });
  const outcomes=await Promise.allSettled(workers);
  for(const r of outcomes)if(r.status==='rejected')throw r.reason;
  times.sort((a,b)=>a-b);
  const quantile=q=>Math.round(times[Math.ceil(q*times.length)-1]);
  console.log(JSON.stringify({name,requests:total-before,clients:clients.length,
    elapsedMs:Math.round(performance.now()-start),clientP50ms:quantile(.5),clientP95ms:quantile(.95)}));
}

try {
  const db=await mf.getD1Database('DB');
  await seed(db);
  console.log(JSON.stringify({local:true,revision:release.commit,players:players.length,posts,concurrency}));
  await measure('join',players,async p=>{
    const data=await request(p,'/match/join',{ticketId:p.ticketId,game:'cs2',mode:'casual',mic:true});
    assert.ok(['found','searching'].includes(data.status));
  });
  const status=p=>request(p,'/match/status?ticketId='+p.ticketId);
  await measure('paired',players,async p=>{
    const data=await status(p);
    assert.equal(data.status,'found');
    assert.notEqual(data.opponent.id,p.id);
    assert.equal(data.opponent.gameTag,undefined);
    p.room=data.matchId;p.peer=byId.get(data.opponent.id);
  });
  const rooms=new Set(players.map(p=>p.room));
  assert.equal(rooms.size,players.length/2);
  for(const p of players){
    assert.equal(p.peer?.peer?.id,p.id);
    assert.equal(p.room,p.peer.room);
  }
  await measure('ready',players,async p=>{
    const data=await request(p,'/match/ready',{ticketId:p.ticketId,matchId:p.room,gameTag:'local-'+p.n});
    assert.ok(data.ready);
  });
  await measure('confirmed',players,async p=>{
    const data=await status(p);
    assert.equal(data.matchId,p.room);
    assert.equal(data.opponent.id,p.peer.id);
    assert.equal(data.opponent.gameTag,'local-'+p.peer.n);
  });
  await measure('leave',players.filter(p=>p.n<p.peer.n),async p=>{
    assert.equal((await request(p,'/match/leave',{ticketId:p.ticketId})).status,'idle');
  });
  assert.equal((await db.prepare('SELECT count(*) AS n FROM seats').first()).n,0);
  // 120 non-overlapping combinations, across all five concrete servers,
  // both modes and two disjoint sets of twelve titles. Only an alternate
  // game can find a paused player. No one may claim a room before wake.
  const waiting=players.slice(0,120),online=players.slice(120,240);
  const opts=i=>({mode:i>=60?'competitive':'casual',mic:true,region:['cn','asia','eu','na','oce'][Math.floor(i/12)%5]});
  await measure('pause',waiting,async(p,i)=>{
    p.ticketId=id();
    const ticket=await request(p,'/match/join',{...opts(i),ticketId:p.ticketId,game:games[i%12]});
    assert.equal(ticket.status,'searching');
    const watch=await request(p,'/match/watch',{ticketId:p.ticketId,minutes:30});
    assert.ok(watch.watchUntil>watch.watchFrom);
    p.watchUntil=watch.watchUntil;
  });
  assert.deepEqual((await request(online[0],'/match/activity')).waiting,[]);
  await measure('flexible',online,async(p,i)=>{
    p.ticketId=id();
    const data=await request(p,'/match/join',{...opts(i),ticketId:p.ticketId,game:games[12+i%12],extraGames:[games[i%12]]});
    assert.equal(data.status,'searching');
  });
  assert.equal((await db.prepare('SELECT count(*) AS n FROM seats WHERE room IS NOT NULL').first()).n,0);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM seats WHERE alert_at IS NOT NULL').first()).n,waiting.length);
  await measure('wake',waiting,async(p,i)=>{
    const result=await request(p,'/match/wake',{ticketId:p.ticketId,watchUntil:p.watchUntil});
    assert.equal(result.status,'found');
    assert.equal(result.game,games[i%12]);
    assert.equal(result.opponent.id,online[i].id);
  });
  assert.equal((await db.prepare('SELECT count(DISTINCT room) AS n FROM seats').first()).n,waiting.length);
  await measure('endFlexible',online,async p=>{
    assert.equal((await request(p,'/match/leave',{ticketId:p.ticketId})).status,'idle');
  });
  assert.equal((await db.prepare('SELECT count(*) AS n FROM seats').first()).n,0);
  const queries=['order=recent','category=team','query=双排','query=双排练习组','order=popular','order=recommended'];
  await measure('twoPages',players,async(p,i)=>{
    const path='/posts?social=1&'+encodeURI(queries[i%queries.length]);
    const first=await request(p,path);
    assert.ok(first.next);
    const second=await request(p,path+'&cursor='+encodeURIComponent(first.next));
    const list=[...first.posts,...second.posts];
    assert.equal(list.length,16);
    assert.equal(new Set(list.map(item=>item.id)).size,16);
    if(path.includes('query='))assert.ok(list.every(item=>item.content==='双排练习组'));
  });
  // Exercise a cold start with every external site offline. The first
  // reader takes a lease, and concurrent readers still receive safe links.
  publisherRequests.clear();
  await measure('community',players,async(p,i)=>{
    const game=games[i%games.length];
    const path=i%3===0?'/forum/news':i%3===1?'/forum/news?view=all':'/forum/news?game='+game;
    const data=await request(p,path);
    assert.equal(data.directory.length,games.length);
    if(i%3===0){
      assert.ok(data.channels.length<=3);
      assert.ok(data.channels.every(c=>c.items.length===1&&data.asOf-c.items[0].published<=90*86400000));
    }else if(i%3===1){
      assert.deepEqual(new Set(data.channels.map(c=>c.game)),new Set(games));
      assert.ok(data.channels.every(c=>c.items.length>=1&&c.items.length<=5));
    }else assert.deepEqual(data.channels.map(c=>c.game),[game]);
    const events=[['recommended',game,'shown'],['recommended',game,'shown'],['latest',game,'open']];
    await request(p,'/forum/counts',{owner:p.id,revision:0,events});
  });
  assert.ok(publisherRequests.size>0&&publisherRequests.size<=games.length);
  assert.ok([...publisherRequests.values()].every(count=>count===1));
  assert.equal((await db.prepare("SELECT sum(amount) AS n FROM community_counts WHERE action='shown'").first()).n,2*players.length);
  assert.equal((await db.prepare("SELECT sum(amount) AS n FROM community_counts WHERE action='open'").first()).n,players.length);
  // Concurrent first contributions to the same announcement must not
  // create duplicate topics, votes, comments or phantom community posts.
  const news=await request(players[0],'/forum/news?game=cs2');
  const thread='/forum/news/cs2/'+news.discussions[news.channels[0].items[0].url].topic;
  await measure('newsDiscussion',players,async(p,i)=>{
    await request(p,thread+'/vote',{owner:p.id,choice:i%3},'PUT');
    const input={owner:p.id,content:'测试留言 '+i,client:id()};
    const posted=await request(p,thread+'/replies',input);
    if(i%8===0)assert.equal((await request(p,thread+'/replies',input)).id,posted.id);
  });
  const discussion=await request(players[0],thread);
  assert.equal(discussion.total,players.length);
  assert.equal(discussion.replies.length,20);
  assert.equal(discussion.poll.counts.reduce((a,b)=>a+b),players.length);
  assert.equal(discussion.poll.mine,0);
  assert.equal((await db.prepare('SELECT count(*) n FROM news_topics').first()).n,1);
  // Submit all four-person quick fills through the Worker. No preallocated
  // teams: correctness depends on the atomic claim-or-create path in D1.
  await measure('quickSquads',players,async p=>{
    const team=await request(p,'/squads/enter',{action:'quick',game:'cs2',mode:'casual',mic:true,region:'asia',capacity:4});
    p.squad=team.id;
  });
  const groups=new Set(players.map(p=>p.squad));
  assert.equal(groups.size,players.length/4);
  await measure('rosters',players,async p=>{
    const {room}=await request(p,'/squads/room',{room:p.squad});
    assert.equal(room.players.length,4);
    assert.ok(room.players.every(x=>!x.ready&&x.gameTag===undefined&&byId.get(x.id)?.squad===p.squad));
    assert.equal(room.players.some(x=>x.id===p.id),true);
    p.leader=room.owner===p.id;p.version=room.version;
    assert.equal(!!room.code,p.leader);
  });
  await measure('readySquads',players,async p=>{
    await request(p,'/squads/update',{action:'ready',version:p.version,room:p.squad,ready:true,remember:true,gameTag:'squad-'+p.n});
  });
  await measure('confirmedSquads',players,async p=>{
    const {room}=await request(p,'/squads/room',{room:p.squad});
    assert.equal(room.players.length,4);
    for(const x of room.players){
      assert.ok(x.ready);
      assert.equal(x.gameTag,'squad-'+byId.get(x.id).n);
    }
    const {teammates}=await request(p,'/match/recent');
    assert.equal(teammates.length,3);
    assert.ok(teammates.every(x=>x.peer!==p.id&&byId.get(x.peer)?.squad===p.squad));
  });
  await measure('disband',players.filter(p=>p.leader),async p=>{
    await request(p,'/squads/update',{action:'leave',room:p.squad,version:p.version});
  });
  assert.equal((await db.prepare('SELECT count(*) AS n FROM squad_members').first()).n,0);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM squads').first()).n,0);
  // A separate wave discovers teams exclusively through public posts.
  // The synthetic feed gives every odd-numbered player CS2 team posts.
  const captains=players.filter(p=>p.n%4===1);
  const theirPosts=p=>'/posts?category=team&author='+p.id;
  await measure('attachPosts',captains,async p=>{
    const {id}=await request(p,'/squads/enter',{action:'create',capacity:4,game:'cs2',mode:'casual',mic:true});
    const {room}=await request(p,'/squads/room',{room:id});
    const [post]=(await request(p,theirPosts(p))).posts;
    p.article=post.id;p.group=id;
    await request(p,'/squads/update',{action:'recruit',room:id,version:room.version,post:post.id});
  });
  const cardFor=p=>'/squads/recruiting?post='+encodeURIComponent(p.article);
  await measure('joinFromPosts',players.filter(p=>!p.article),async p=>{
    const captain=captains[Math.floor(p.n/4)];
    const [post]=(await request(p,theirPosts(captain))).posts;
    assert.equal(post.id,captain.article);
    assert.equal(post.recruitment.capacity,4);
    const {card}=await request(p,cardFor(captain));
    assert.ok(card.members>=1&&card.members<4&&card.capacity===4);
    assert.equal(card.code,undefined);
    const {id}=await request(p,'/squads/enter',{action:'join',mic:false,offer:card.offer});
    assert.equal(id,captain.group);
  });
  await measure('closedPosts',captains,async p=>{
    const {room}=await request(p,'/squads/room',{room:p.group});
    assert.equal(room.players.length,4);
    assert.ok(room.players.every(x=>Math.floor(byId.get(x.id).n/4)===Math.floor(p.n/4)));
    assert.equal(room.recruitment,null);
    assert.equal((await request(p,cardFor(p))).card,null);
    await request(p,'/squads/update',{action:'leave',room:p.group,version:room.version});
  });
  assert.equal((await db.prepare('SELECT count(*) AS n FROM squad_members').first()).n,0);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM squads').first()).n,0);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM posts').first()).n,posts);
  // Every pair drafts a new, application-only post. Check that the right
  // reservation transfers to the right private squad exactly once.
  const hosts=players.filter(p=>p.n%2===0),guests=players.filter(p=>p.n%2===1);
  const rally={capacity:2,region:'any',mode:'casual',approval:true,requireMic:false,
    mic:false,rules:{platform:'pc',chapter:'fresh'},starts:null};
  await measure('draftAndPublish',hosts,async p=>{
    const draft={game:'itt',content:'一起通关',type:'team',plan:rally};
    const {ref}=await request(p,'/drafts',{draft});
    const payload={type:'team',content:draft.content,gameName:'双人成行',rally,ref,studioKey:id()};
    const {post}=await request(p,'/posts',payload);
    const retry=await request(p,'/posts',payload);
    assert.equal(retry.post.id,post.id);
    assert.equal(retry.recovered,true);
    assert.equal((await request(p,'/drafts')).drafts.length,0);
    p.path='/posts/'+post.id+'/rally';
    p.plan=post.rally.offer;
  });
  await measure('requestPlaces',guests,async p=>{
    const h=players[p.n-1];
    const {card}=await request(p,h.path);
    assert.equal(card.offer,h.plan);
    await request(p,h.path,{action:'reserve',offer:h.plan,mic:false});
    const {items}=await request(p,'/rallies/mine');
    assert.equal(items.length,1);
    assert.equal(items[0].approved,0);
  });
  await measure('approveAndLaunch',hosts,async p=>{
    const {roster}=await request(p,p.path);
    assert.equal(roster.length,1);
    assert.equal(roster[0].id,players[p.n+1].id);
    await request(p,p.path,{action:'approve',offer:p.plan,request:roster[0].request});
    const {id}=await request(p,'/squads/enter',{action:'launch',rally:p.plan,mic:false});
    p.private=id;
  });
  await measure('useReservation',guests,async p=>{
    const h=players[p.n-1];
    const {card}=await request(p,h.path);
    assert.equal(card.approved,1);
    assert.equal(card.members,2);
    const joined=await request(p,'/squads/enter',{action:'join',rally:h.plan,mic:false});
    assert.equal(joined.id,h.private);
    const {room}=await request(p,'/squads/room',{room:joined.id});
    assert.equal(room.code,null);
    assert.equal(room.players.length,2);
  });
  assert.equal((await db.prepare('SELECT count(*) AS n FROM rally_seats').first()).n,0);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM post_drafts').first()).n,0);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM posts').first()).n,posts+hosts.length);
  await measure('finishRallies',hosts,async p=>{
    const {room}=await request(p,'/squads/room',{room:p.private});
    await request(p,p.path,{action:'close',offer:p.plan});
    await request(p,'/squads/update',{action:'leave',room:p.private,version:room.version});
  });
  assert.equal((await db.prepare('SELECT count(*) AS n FROM squad_members').first()).n,0);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM squads').first()).n,0);
  await measure('growth',players,async p=>{
    const {day}=await request(p,'/growth');
    const result=await request(p,'/growth/claim',{action:'checkin',day});
    assert.equal(result.granted,10);
    assert.equal(result.attendance.checked,true);
    const duplicate=await request(p,'/growth/claim',{action:'checkin',day});
    assert.equal(duplicate.granted,0);
  });
  console.log(JSON.stringify({requests:total,rooms:rooms.size,alertedPairs:waiting.length,squads:groups.size,recruited:captains.length,bookings:hosts.length,remainingSeats:0,ok:true}));
}finally{
  await mf.dispose();
}
