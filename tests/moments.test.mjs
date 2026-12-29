import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bindings} from './site-db.mjs';
import {visitor,uuid} from './visitor.mjs';
import {games,hash} from '../worker/db.mjs';
import {publishers,headlines,newsCacheKey} from '../worker/official-sources.mjs';
import {readPublisher,refreshNews,refreshPlan} from '../worker/news.mjs';
import baseline from '../worker/news-baseline.json' with {type:'json'};

const now=Date.UTC(2026,11,29),day=86400000;
const link='https://store.steampowered.com/news/app/730/view/';
function steam(title,href=link+'42',time=now-day){
  return `<item><title>${title}</title><description>untrusted body</description><guid isPermaLink="true">${href}</guid><pubDate>${new Date(time).toUTCString()}</pubDate></item>`;
}
const join=(p,community=true,ticketId=uuid())=>p.ask('/match/join',{ticketId,game:'cs2',mode:'casual',mic:true,community});
const tune=(p,choices,enabled=true,revision=0)=>p.ask('/forum/interests',{owner:p.id,revision,choices,enabled},200,'PUT');
const counters='/forum/counts',report='/admin/community';
const count=(p,events,revision=0)=>p.ask(counters,{owner:p.id,revision,events});
const site=async()=>{
  const env=bindings(),db=env.DB.db;
  const [a,b,admin]=await Promise.all(['小夜','秋雨','星月'].map(n=>visitor(env).signup(n)));
  const subject=await hash('wasd-identity:email:owner@example.test');
  db.prepare('INSERT INTO moderation_owners VALUES(?)').run(subject);
  db.prepare("INSERT INTO account_links VALUES(?,?,'email',?,'o•••@example.test',?)").run(uuid(),admin.id,subject,Date.now());
  await admin.ask('/admin/session',{password:admin.login.password});
  return {env,db,a,b,admin,guest:visitor(env)};
};

test('every game has an HTTPS publisher and all packaged headlines point to a matching article route',()=>{
  assert.deepEqual(Object.keys(publishers).sort(),[...games].sort());
  assert.equal(Object.keys(baseline).length,games.length);
  for(const game of games){
    const source=publishers[game],home=new URL(source.url);
    assert.equal(home.protocol,'https:');
    const feed=new URL(source.feed);
    assert.equal(feed.protocol,'https:');
    assert.equal(feed.origin,({genshin:'https://sg-public-api-static.hoyoverse.com',spatula:'https://apps.game.qq.com'})[game]||home.origin);
    assert.equal(baseline[game].length,3);
    for(const item of baseline[game]){
      const url=new URL(item.url);
      assert.equal(url.origin,home.origin);
      assert.match(url.pathname,source.path);
      assert.equal(url.search,'');
      if(source.fragment)assert.match(url.hash,source.fragment);
      else assert.equal(url.hash,'');
      assert.ok(item.published>0&&item.published<=Date.now());
      assert.ok(item.title&&item.title.length<=180);
      assert.deepEqual(Object.keys(item).sort(),['published','title','url']);
    }
  }
});

test('publisher metadata is dated, de-duplicated, sorted and restricted to the specific game and path',()=>{
  const rss=[
    steam('First',link+'7',now-2*day),steam('A &amp; B &#39;hotfix&#39;',link+'9?tracking=23#x'),
    steam('duplicate',link+'9'),steam('Future',link+'10',now+day),
    steam('Unrelated',link.replace('730','570')+'8'),steam('Broken',link+'view'),
    steam('Offsite','https://elsewhere.test/news/app/730/view/42'),
    steam('Account','https://abc@store.steampowered.com/news/app/730/view/42'),
    steam('Relative redirect','//external.example/news/app/730/view/42'),
    steam('Unsafe','javascript:alert(1)')
  ].join('');
  assert.deepEqual(headlines('cs2',rss,now),[{title:"A & B 'hotfix'",url:link+'9',published:now-day},
    {title:'First',url:link+'7',published:now-2*day}]);
  assert.deepEqual(headlines('lol','<script id="__NEXT_DATA__">bad</script>',now),[]);
  const riot={props:{pageProps:{page:{blades:[{items:[{title:'版本更新',publishedAt:new Date(now-day).toISOString(),
    action:{payload:{url:'/zh-tw/news/game-updates/version-24/'}}}]}]}}}};
  assert.equal(headlines('lol','<script id="__NEXT_DATA__">'+JSON.stringify(riot)+'</script>',now)[0].url,
    'https://www.leagueoflegends.com/zh-tw/news/game-updates/version-24/');
  assert.deepEqual(headlines('fortnite','2026年12月1日</span></span><a class="news" href="/news/season"><h3>New <span>Season</span></h3>',now),[]);
  const update=(folder,date,title)=>`<a class="item-inner" href="https://party.163.com/update/${folder}/35182_1323947.html">
    <p class="p-tit">${title}</p><div class="time-box"><p>${date}</p></div></a>`;
  const records=headlines('eggy',update('20261224','12-10','更新公告')+update('20260103','12-29','年末')+
    update('20260302','02-31','错日')+update('20261224','12-11','错站').replace('party.163.com','elsewhere.test'),now);
  assert.deepEqual(records.map(i=>[i.title,i.published]),[['更新公告',Date.UTC(2026,11,10)],['年末',Date.UTC(2025,11,29)]]);
  assert.equal(headlines('idv','<a href="//id5.163.com/news/update/20260722/26477_1308605.html"><p><i>公告</i> 更新</p></a>',now)[0].title,'更新');
});

test('publisher reader handles UTF16 and caps actual bytes including chunked bodies',async()=>{
  const xml='<?xml?><item><title>Holiday</title><pubDate>'+new Date(now-day).toUTCString()+
    '</pubDate><a10:link href="https://www.minecraft.net/en-us/article/test" /></item>';
  const input=await readPublisher(new Response(Buffer.from(xml,'utf16le')));
  assert.equal(headlines('minecraft',input,now)[0].title,'Holiday');
  assert.equal(await readPublisher(new Response(null,{status:301})), '');
  assert.equal(await readPublisher(new Response('tiny',{headers:{'Content-Length':'9999999'}})), '');
  assert.equal(await readPublisher(new Response(new Uint8Array(1024*1024+1))), '');
});

test('a publisher lease coalesces readers, blocks redirects, preserves last good results and backs off after errors',async()=>{
  const {DB}=bindings(),db=DB.db;
  let reads=0;
  const request=async(url,options)=>{
    assert.equal(url,publishers.cs2.feed);
    assert.equal(options.redirect,'manual');
    assert.equal(new Headers(options.headers).get('cookie'),null);
    reads++;
    return new Response(steam('Official'));
  };
  await Promise.all([1,2,3,4].map(()=>refreshNews(DB,'cs2',now,request)));
  assert.equal(reads,1);
  await refreshNews(DB,'cs2',now+3600000,request);
  await refreshNews(DB,'invalid-game',now+3600000,request);
  assert.equal(reads,1);
  const failed=now+4*3600000;
  await refreshNews(DB,'cs2',failed,async()=>new Response('Blocked',{status:503}));
  await refreshNews(DB,'cs2',failed+1000,request);
  assert.equal(reads,1);
  const cache=db.prepare('SELECT * FROM news_cache').get();
  assert.equal(cache.refreshed,now);
  assert.equal(cache.outcome,'http_503');
  assert.equal(cache.retry,failed+600000);
  assert.deepEqual(JSON.parse(cache.items),[{url:link+'42',title:'Official',published:now-day}]);
  await refreshNews(DB,'cs2',failed+600001,request);
  assert.equal(reads,2);
});

test('refused requests and publisher retry dates delay even a popular channel without altering an article',async()=>{
  const {DB}=bindings();
  const cache=()=>DB.db.prepare('SELECT * FROM news_cache WHERE game=?').get(newsCacheKey('fortnite'));
  let calls=0;
  const refusal=async()=>{
    calls++;
    return new Response(null,{status:403});
  };
  await refreshNews(DB,'fortnite',now,refusal);
  await refreshNews(DB,'fortnite',now+day-1,refusal);
  assert.equal(calls,1);
  assert.equal(cache().retry,now+day);
  assert.equal(cache().outcome,'http_403');
  await refreshNews(DB,'fortnite',now+day,async()=>new Response(null,
    {status:429,headers:{'Retry-After':'7200'}}));
  assert.equal(cache().retry,now+day+7200000);
  await refreshNews(DB,'fortnite',now+2*day,async()=>new Response(null,
    {status:503,headers:{'Retry-After':new Date(now+4*day).toUTCString()}}));
  assert.equal(cache().retry,now+4*day);
});

test('publisher failures are bounded, private, and cannot overwrite a newer successful refresh',async()=>{
  const {env,db,admin,guest}=await site();
  const time=Date.now();
  const cases=[
    ['cs2','network',()=>{throw Error('private error detail');}],
    ['dota2','empty',()=>new Response('')],
    ['ow2','format',()=>new Response('no article content')],
    ['itt','size',()=>new Response(new Uint8Array(1024*1024+1))],
    ['valorant','timeout',()=>{throw new DOMException('private error detail','TimeoutError');}],
    ['eggy','http_307',(_,options)=>{
      assert.equal(options.headers['Accept-Language'],'zh-CN,zh;q=0.9');
      return Response.redirect('https://elsewhere.test/',307);
    }]
  ];
  for(const [game,,fn] of cases)await refreshNews(env.DB,game,time,fn);
  let resume;
  const blocked=new Promise(resolve=>{resume=resolve;});
  const older=refreshNews(env.DB,'apex',time,()=>blocked);
  const rows=(await admin.ask(report)).cache.channels;
  for(const [game,status] of cases){
    const row=rows.find(r=>r.game===game);
    assert.equal(row.status,status);
    assert.equal(row.retry,time+600000);
    assert.equal(row.refreshed,0);
  }
  assert.equal(rows.find(r=>r.game==='apex').status,'pending');
  assert.ok(!JSON.stringify(rows).includes('private error detail'));
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM news_cache').all()).includes('private error detail'));
  const channel=(await guest.ask('/forum/news?game=eggy')).channels[0];
  assert.deepEqual(Object.keys(channel).sort(),['archived','game','items','refreshed']);
  const later=time+600001;
  await refreshNews(env.DB,'apex',later,async()=>new Response(steam('Official update',
    'https://store.steampowered.com/news/app/1172470/view/55',time-100)));
  resume(new Response(null,{status:502}));
  await older;
  const active=db.prepare("SELECT * FROM news_cache WHERE game='apex'").get();
  assert.equal(active.outcome,'ok');
  assert.equal(active.retry,later+3*3600000);
  assert.equal(JSON.parse(active.items)[0].title,'Official update');
});

test('the API ranks by the signed-in profile only, excludes reduced games and keeps old issues in the archive',async()=>{
  const {env,db,a,b,guest}=await site();
  const endpoint='/forum/news';
  const saved=db.prepare('INSERT INTO news_cache(game,items,refreshed) VALUES(?,?,?)');
  const time=Date.now();
  // Dated fixtures use the running clock, independent of the release snapshot.
  const recent=['delta','peace','cs2','genshin','pal'];
  for(const [index,key] of recent.entries()){
    const articles=baseline[key].map((article,i)=>({...article,published:time-(index+1+i)*1000}));
    if(key==='pal')articles[0].published=time+day;
    saved.run(newsCacheKey(key),JSON.stringify(articles),time);
  }
  const featured=await guest.ask(endpoint);
  assert.equal(featured.directory.length,games.length);
  assert.equal(featured.personalized,false);
  assert.deepEqual(featured.channels.map(c=>c.game),['delta','peace','cs2']);
  assert.ok(featured.channels.every(c=>c.items.length===1));
  const all=await guest.ask(endpoint+'?view=all');
  assert.equal(all.channels.length,games.length);
  assert.equal(new Set(all.channels.map(c=>c.game)).size,games.length);
  assert.deepEqual(all.channels.slice(0,5).map(c=>c.game),recent);
  assert.ok(all.channels.every(c=>c.items.length<=5&&c.items.every(item=>item.published<=time)));
  assert.equal(all.channels[4].items.length,2);
  assert.equal(all.channels[4].items[0].url,baseline.pal[1].url);
  await guest.ask(endpoint+'?view=all&game=lol',null,400);
  await guest.ask(endpoint+'?view=unknown',null,400);
  await guest.ask(endpoint+'?game=https://elsewhere.example',null,400);
  await tune(a,{cs2:-1,pal:1});
  await tune(b,{genshin:1,pal:-1});
  const mine=await a.ask(endpoint),theirs=await b.ask(endpoint);
  assert.equal(mine.channels[0].game,'pal');
  assert.equal(mine.personalized,true);
  assert.ok(!mine.channels.some(c=>c.game==='cs2'));
  assert.equal(theirs.channels[0].game,'genshin');
  assert.deepEqual(theirs.channels[0].items,all.channels[3].items.slice(0,1));
  assert.deepEqual((await a.ask(endpoint+'?view=all')).channels,all.channels);
  const specific=await b.ask(endpoint+'?game=genshin');
  assert.equal(specific.channels[0].items.length,3);
  assert.match(specific.channels[0].items[0].url,/^https:\/\/genshin\.hoyoverse\.com\/zh-tw\/news\/detail\/\d+$/);
  assert.equal((await a.ask(endpoint+'?game=cs2')).channels[0].game,'cs2');
  assert.ok(!JSON.stringify(mine).includes(a.id));
  const stale=Date.now()-110*day;
  await refreshNews(env.DB,'pal',Date.now(),async()=>new Response(steam('Old',
    'https://store.steampowered.com/news/app/1623730/view/5678',stale)));
  assert.ok(!(await a.ask(endpoint)).channels.some(row=>row.game==='pal'));
  assert.equal((await a.ask(endpoint)).personalized,false);
  assert.equal((await a.ask(endpoint+'?game=pal')).channels[0].items[0].title,'Old');
  await tune(a,{pal:1},false,1);
  const off=await a.ask(endpoint);
  assert.deepEqual(off.channels,featured.channels);
  assert.equal(off.personalized,false);
  await tune(a,Object.fromEntries(games.map(g=>[g,-1])),true,2);
  assert.deepEqual((await a.ask(endpoint)).channels,[]);
  assert.equal((await a.ask(endpoint+'?view=all')).channels.length,games.length);
});

test('story push reporting exposes rolling aggregate attempts only to the owner',async()=>{
  const {admin,a,db}=await site();
  const hour=Math.floor(Date.now()/3600000);
  await a.ask(report,null,403);
  const add=db.prepare('INSERT INTO story_push_counts(hour,accepted,skipped,retired,failed) VALUES(?,?,?,?,?)');
  add.run(hour,3,2,1,2);
  add.run(hour-30,1,1,0,1);
  add.run(hour-170,4,7,0,3);
  const day=(await admin.ask(report+'?days=1')).push;
  assert.deepEqual(day,{devices:0,accepted:3,skipped:2,retired:1,failed:2});
  db.prepare(`INSERT INTO story_push_devices(id,player,session,endpoint_hash,sealed,bucket,locale,zone,added)
    SELECT 'test-private',player,token_hash,'secret','sealed',1,'en','UTC',0 FROM sessions WHERE player=?`).run(a.id);
  const week=(await admin.ask(report+'?days=7')).push;
  assert.deepEqual(week,{devices:1,accepted:4,skipped:3,retired:1,failed:3});
  await a.ask('/session/logout',{});
  assert.equal((await admin.ask(report)).push.devices,0);
});

test('counters reject invalid actions, excessive batches and other accounts, and ignore opted-out or stale clients',async()=>{
  const {a,b,admin,guest,db}=await site();
  const event=['recommended','cs2','shown'],input={owner:a.id,revision:0,events:[event]};
  await guest.ask(counters,input,401);
  await guest.ask(report,null,401);
  await a.ask(report,null,403);
  await admin.ask(report+'?days=30',null,400);
  await b.ask(counters,input,409);
  for(const events of [[],[...Array(33).fill(event)],[null],[['following','cs2','matched']],
    [['recommended','secret','like']],[['home','cs2','match']],[[...event,'payload']]])
    await a.ask(counters,{...input,events},400);
  await a.ask(counters,{...input,post:uuid()},400);
  await count(a,[event,event,['recommended','cs2','like'],['following','','share'],['latest','lol','comment']]);
  await count(a,[event]);
  await tune(a,{},false);
  await count(a,[event],0);await count(a,[event],1);
  await tune(a,{},true,1);
  await count(a,[event],0);
  const stats=await admin.ask(report);
  assert.equal(stats.total.shown,3);
  assert.equal(stats.cache.channels.length,games.length);
  assert.equal(stats.cache.channels.filter(row=>row.automatic).length,games.length);
  assert.equal(stats.cache.feeds,0);
  assert.equal(stats.total.like,1);
  assert.equal(stats.bySource.following.share,1);
  assert.equal(stats.games.find(r=>r.game==='lol').comment,1);
  assert.equal(stats.total.attempts,0);
  assert.ok(!JSON.stringify(stats).includes(a.id));
  assert.deepEqual(db.prepare('PRAGMA table_info(community_counts)').all().map(r=>r.name),
    ['hour','source','game','action','amount']);
  db.prepare("UPDATE community_counts SET hour=hour-170 WHERE action='shown'").run();
  await count(b,[event]);
  assert.equal(db.prepare("SELECT sum(amount) AS n FROM community_counts WHERE action='shown'").get().n,1);
});

test('server funnel counts only real accepted community tickets once and waits for both players to ready up',async()=>{
  const {a,b,admin}=await site();
  await tune(b,{},false);
  await count(a,[['recommended','cs2','match'],['recommended','cs2','match']]);
  const mine=await join(a);
  await join(a,true,mine.ticketId);
  const peer=await join(b);
  assert.equal(peer.status,'found');
  const ready=(p,t)=>p.ask('/match/ready',{ticketId:t.ticketId,matchId:peer.matchId});
  await ready(a,mine);
  assert.equal((await admin.ask(report)).total.ready,0);
  await ready(b,peer);
  await a.ask('/match/leave',{ticketId:mine.ticketId});
  await join(a,false);
  const stats=await admin.ask(report+'?days=1');
  const {match,attempts,matched,ready:done}=stats.total;
  assert.deepEqual({match,attempts,matched,done},{match:2,attempts:1,matched:1,done:1});
  assert.equal(stats.games[0].ready,1);
  assert.equal((await admin.ask('/admin/matching')).summary.attempts,3);
});

test('quick publishing is idempotent and inline replies use the moderated comment path, including a missing reference',async()=>{
  const {a,b,admin}=await site();
  const content={studioKey:uuid(),type:'discussion',gameName:'CS2',content:'今晚一起吗？',images:[],tags:['练图']};
  const {post}=await a.ask('/posts',content);
  const {post:again,recovered}=await a.ask('/posts',content);
  assert.equal(recovered,true);
  assert.equal(post.id,again.id);
  assert.equal(post.autoTitle,true);
  await a.ask('/posts',{...content,content:'replacement'},409);
  const comments='/posts/'+encodeURIComponent(post.id)+'/comments';
  const {comment}=await b.ask(comments,{content:'晚上见'});
  const {comment:reply}=await a.ask(comments,{content:'好！',replyTo:comment.id});
  const list=await a.ask(comments+'?limit=3&order=new');
  assert.equal(list.total,2);
  assert.equal(list.comments.find(c=>c.id===reply.id).reply.id,comment.id);
  const {actual}=await admin.ask(report);
  assert.deepEqual(actual,{posts:1,authors:1,comments:2});
  await b.ask('/comments/'+encodeURIComponent(comment.id),null,200,'DELETE');
  await a.ask(comments,{content:'长按回复',replyTo:comment.id},404);
});

test('timeline previews and follow shortcuts obey both directions of blocking and account preferences',async()=>{
  const {env,a,b,admin,guest}=await site();
  const endpoint='/posts?order=latest&social=1';
  const one=async p=>(await p.ask(endpoint)).posts[0];
  const {post}=await a.ask('/posts',{content:'我的首帖'});
  const comments='/posts/'+encodeURIComponent(post.id)+'/comments';
  const c=await visitor(env).signup('微风拂面');
  await b.ask(comments,{content:'可见的回复'});
  await a.ask(comments,{content:'感谢大家'});
  await admin.ask(comments,{content:'我屏蔽了这个玩家'});
  await c.ask(comments,{content:'这个玩家屏蔽了我'});
  assert.equal((await one(guest)).preview,undefined);
  assert.equal((await one(a)).canFollow,undefined);
  assert.equal((await one(b)).canFollow,true);
  assert.equal((await one(b)).preview.length,2);
  await b.ask('/blocks',{peer:admin.id});
  await c.ask('/blocks',{peer:b.id});
  const view=await one(b);
  assert.equal(view.comments,2);
  assert.deepEqual(view.preview.map(x=>x.text).sort(),['可见的回复','感谢大家'].sort());
  await b.ask('/connections/'+a.id,{},200,'PUT');
  assert.equal((await one(b)).canFollow,undefined);
  assert.equal((await one(c)).canFollow,true);
  await a.ask('/privacy',{allowFollows:false},200,'PUT');
  assert.equal((await one(c)).canFollow,undefined);
  await a.ask('/blocks',{peer:b.id});
  assert.equal(await one(b),undefined);
});

test('freshness competes with favorites, matchmaking and browsing without sharing preferences',async()=>{
  const {db,a,b,guest}=await site();
  const time=Date.now(),endpoint='/forum/news';
  const save=db.prepare('INSERT INTO news_cache(game,items,refreshed) VALUES(?,?,?)');
  for(const key of games){
    const age={minecraft:1,genshin:2,spatula:3,cs2:24,valorant:10,lol:24*20,apex:24*45}[key]||24*95;
    save.run(newsCacheKey(key),JSON.stringify([{...baseline[key][0],published:time-age*3600000}]),time);
  }
  const order=async actor=>(await actor.ask(endpoint)).channels.map(c=>c.game);
  const common=['minecraft','genshin','spatula'];
  assert.deepEqual(await order(guest),common);
  await tune(a,{apex:1});
  assert.deepEqual(await order(a),common);
  await tune(b,{lol:1});
  assert.deepEqual(await order(b),['minecraft','genshin','lol']);
  await tune(b,{},true,1);
  await a.ask('/forum/signals',{owner:a.id,revision:1,game:'valorant',kind:'read'});
  assert.deepEqual(await order(a),['valorant','minecraft','genshin']);
  const ticketId=uuid();
  await join(a,true,ticketId);
  await a.ask('/match/leave',{ticketId});
  assert.deepEqual(await order(a),['cs2','valorant','minecraft']);
  await b.ask('/users/'+b.id+'/game-preferences',{gameId:'cs2'});
  assert.deepEqual(await order(b),['cs2','minecraft','genshin']);
  await tune(a,{cs2:-1},true,1);
  assert.deepEqual(await order(a),['valorant','minecraft','genshin']);
  await tune(a,{},false,2);
  assert.deepEqual(await order(a),common);
  assert.deepEqual(await order(guest),common);
});

test('mixed news rotates through all sources in bounded batches and respects active leases',()=>{
  const cache=new Map(games.map(game=>[game,undefined]));
  const visible=[{game:games.at(-1)},{game:games.at(-2)}];
  const checked=new Set();
  for(let round=0;round<5;round++){
    const plan=refreshPlan(cache,visible,now);
    if(!round)assert.deepEqual(plan.games.slice(0,2),visible.map(r=>r.game));
    assert.ok(plan.updating&&plan.games.length<=5);
    for(const game of plan.games){
      assert.ok(!checked.has(game));
      checked.add(game);
      cache.set(game,{outcome:'pending',retry:now+600000});
    }
  }
  assert.equal(checked.size,games.length);
  assert.deepEqual(refreshPlan(cache,visible,now+1000),{games:[],updating:true,nextCheckMs:599000});
  assert.deepEqual(refreshPlan(cache,visible,now+30000),{games:[],updating:false,nextCheckMs:570000});
});
