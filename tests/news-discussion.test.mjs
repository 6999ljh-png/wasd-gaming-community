import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bindings} from './site-db.mjs';
import {visitor,uuid} from './visitor.mjs';
import {games,hash} from '../worker/db.mjs';
import {newsCacheKey,publishers} from '../worker/official-sources.mjs';
import {refreshNews} from '../worker/news.mjs';
import {vaultFixture} from './vault-fixture.mjs';
import {migrations,planOf} from '../deploy/migrations.mjs';
import {archive,latestArchive} from '../worker/vault.mjs';
import {restoreEmpty} from '../deploy/restore-empty.mjs';

const root='/forum/news',mine=root+'?view=mine',endpoint=(game,key)=>root+'/'+game+'/'+key;
const poll=(p,path,choice,status=200)=>p.ask(path+'/vote',{owner:p.id,choice},status,'PUT');
const reply=(p,path,content,patch={},status=200)=>p.ask(path+'/replies',{owner:p.id,client:uuid(),content,...patch},status);
const remove=(p,path,key,status=200)=>p.ask(path+'/replies/'+key,null,status,'DELETE');
const articles=(data,game)=>data.channels.filter(ch=>ch.game===game).flatMap(ch=>
  ch.items.map(item=>({...item,...data.discussions[item.url]})));
const setup=async(env=bindings())=>{
  const [a,b]=await Promise.all(['落雨','星海'].map(name=>visitor(env).signup(name)));
  const guest=visitor(env),db=env.DB.db;
  const [one,two]=articles(await guest.ask(root+'?game=cs2'),'cs2');
  return {env,db,a,b,guest,path:endpoint('cs2',one.topic),other:endpoint('cs2',two.topic),one};
};
async function owner(env){
  const admin=await visitor(env).signup('闻风'),subject=await hash('wasd-identity:email:owner@example.test');
  env.DB.db.prepare('INSERT INTO moderation_owners VALUES(?)').run(subject);
  env.DB.db.prepare("INSERT INTO account_links VALUES(?,?,'email',?,'o•••@example.test',?)").run(uuid(),admin.id,subject,Date.now());
  await admin.ask('/admin/session',{password:admin.login.password});
  return admin;
}

test('only verified published articles become topics, identical across directory, shelf and rotating cache',async()=>{
  const {db,guest,a}=await setup();
  const all=await guest.ask(root+'?view=all');
  for(const game of games){
    const {topic}=articles(all,game)[0];
    const thread=await guest.ask(endpoint(game,topic));
    assert.deepEqual(thread.poll,{mine:null,counts:[0,0,0]});
    assert.equal(thread.utcOffset,publishers[game].utcOffset||0);
  }
  assert.equal(db.prepare('SELECT count(*) n FROM news_topics').get().n,0);
  const item={title:'官網更新',url:'https://store.steampowered.com/news/app/730/view/98765',published:Date.now()-1000};
  const save=items=>db.prepare('INSERT OR REPLACE INTO news_cache(game,items,refreshed) VALUES(?,?,?)')
    .run(newsCacheKey('cs2'),JSON.stringify(items),Date.now());
  save([item]);
  const {topic}=articles(await guest.ask(root),'cs2')[0];
  const path=endpoint('cs2',topic);
  await guest.ask(endpoint('lol',topic),null,404);
  await a.ask(endpoint('invalid',topic),null,400);
  await a.ask(endpoint('cs2','0'.repeat(64)),null,404);
  await reply(a,endpoint('cs2','a'.repeat(64)),'spoof',{url:item.url},404);
  await reply(a,path,'今晚见',{title:'not trusted',url:'https://outside.example'});
  save([{...item,title:'修订稿'}]);
  const again=articles(await guest.ask(root+'?game=cs2'),'cs2')[0];
  assert.equal(again.topic,topic);assert.equal(again.replies,1);
  save([]);
  assert.equal((await guest.ask(path)).replies[0].content,'今晚见');
  assert.equal((await a.ask(mine)).channels[0].items[0].title,item.title);
  await guest.ask(mine,null,401);
  assert.equal((await guest.ask('/posts')).posts.length,0);
});

test('one private vote per account and article, change, undo and guest reads do not expose other voters',async()=>{
  const {db,guest,a,b,path,other}=await setup();
  await poll(guest,path,2,401);
  await a.ask(path+'/vote',{owner:b.id,choice:1},409,'PUT');
  for(const invalid of [3,-1,true,'1',{},undefined])await poll(a,path,invalid,400);
  await Promise.all([poll(a,path,0),poll(a,path,0),poll(b,path,1)]);
  assert.deepEqual((await guest.ask(path)).poll,{mine:null,counts:[1,1,0]});
  assert.deepEqual((await poll(a,path,1)).poll,{mine:1,counts:[0,2,0]});
  assert.deepEqual((await b.ask(other)).poll,{mine:null,counts:[0,0,0]});
  assert.equal(articles(await b.ask(mine),'cs2')[0].voters,2);
  assert.ok(!JSON.stringify(await b.ask(path)).includes(a.id));
  await poll(a,path,null);await poll(a,path,null);
  assert.deepEqual((await a.ask(path)).poll,{mine:null,counts:[0,1,0]});
  assert.equal((await a.ask(mine)).channels.length,0);
  db.prepare('DELETE FROM players WHERE id=?').run(b.id);
  assert.equal(db.prepare('SELECT count(*) n FROM news_votes').get().n,0);
});

test('article replies use bounded cursors, idempotent writes and block-safe quotes',async()=>{
  const {db,guest,a,b,path,other,one}=await setup();
  await reply(guest,path,'留言',{},401);
  await reply(a,path,' ',{},400);
  await reply(a,path,'a'.repeat(501),{},400);
  await reply(a,path,'账号变更',{owner:b.id},409);
  const client=uuid();
  const [head,again]=await Promise.all([reply(a,path,'晚点来',{client}),reply(a,path,'晚点来',{client})]);
  assert.equal(head.id,again.id);
  await reply(a,path,'误用',{client},409);
  await reply(b,other,'跨帖',{replyTo:head.id},409);
  const child=await reply(b,path,'一起',{replyTo:head.id});
  const before=await guest.ask(path);
  assert.equal(before.total,2);
  assert.equal(before.replies.find(row=>row.id===child.id).reply.content,'晚点来');
  await remove(b,path,head.id,404);
  await remove(a,other,head.id,404);
  await a.ask('/blocks',{peer:b.id});
  assert.equal((await a.ask(path)).total,1);
  const after=await b.ask(path);
  assert.equal(after.total,1);assert.ok(!JSON.stringify(after).includes(a.id));
  assert.ok(!after.replies[0].reply);
  assert.equal(articles(await b.ask(root+'?game=cs2'),'cs2')[0].replies,1);
  await reply(b,path,'再约',{replyTo:head.id},409);
  await b.ask('/reports',{kind:'comment',target:head.id,reason:'spam'},404);
  await remove(a,path,head.id);
  assert.ok(!(await guest.ask(path)).replies[0].reply);
  for(let i=0;i<25;i++)db.prepare(`INSERT INTO news_replies(id,topic,author,client,content,created,counted)
    VALUES(?,?,?,?,?,1000,1)`).run('news:'+uuid(),one.topic,b.id,uuid(),'第'+i+'条');
  const first=await guest.ask(path),second=await guest.ask(path+'?before='+first.next);
  assert.equal(first.replies.length,20);assert.equal(second.replies.length,6);
  assert.equal(second.next,null);assert.equal(new Set([...first.replies,...second.replies].map(r=>r.id)).size,26);
  await guest.ask(path+'?before=123',null,400);
});

test('news reports use server evidence, withdrawals survive mute, and held comments are never published',async()=>{
  const {env,guest,a,b,path}=await setup(),admin=await owner(env);
  await reply(a,path,'把验证码发给我',{},422);
  assert.equal((await guest.ask(path)).total,0);
  const {id}=await reply(a,path,'被举报的文字');
  const own=await reply(a,path,'可自行删除');
  await poll(a,path,0);
  const report=await b.ask('/reports',{kind:'comment',target:id,reason:'spam',evidence:'伪造'});
  assert.equal((await admin.ask('/admin/queue')).open[0].evidence,'被举报的文字');
  await admin.ask('/admin/decision',{reportId:report.id,action:'mute',hours:24,reason:'处理举报',remove:true});
  assert.equal((await guest.ask(path)).total,1);
  await reply(a,path,'禁止发言',{},423);await poll(a,path,1,423);
  await poll(a,path,null);await remove(a,path,own.id);
  assert.equal((await guest.ask(path)).total,0);
});

test('restoring an archive preserves ballots and parent links without reviving a session or cache',async()=>{
  const {env}=await vaultFixture();
  const {a,b,path}=await setup(env);
  const parent=await reply(a,path,'还差一人');
  await reply(b,path,'我来',{replyTo:parent.id});await poll(a,path,2);
  await archive(env,'manual','1'.repeat(40));
  const target=bindings({empty:true});
  await restoreEmpty(env,target.DB,(await latestArchive(env)).key,planOf(await migrations()));
  const result=await visitor(target).ask(path);
  assert.deepEqual(result.poll,{mine:null,counts:[0,0,1]});
  assert.equal(result.replies.find(r=>r.reply).reply.id,parent.id);
  assert.equal(target.DB.db.prepare('SELECT count(*) n FROM sessions').get().n,0);
  assert.deepEqual(target.DB.db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('operations distinguishes news placements, retained contributions and real same-game queue outcomes',async()=>{
  const {env,a,b,path}=await setup(),admin=await owner(env);
  const report=async(days=7)=>(await admin.ask('/admin/community?days='+days)).news;
  const track=(p,action,layout,status=200)=>p.ask('/forum/counts',{owner:p.id,revision:0,events:[['recommended','cs2',action,layout]]},status);
  await track(a,'news','lead');
  await track(a,'newsMatch','lead');
  await track(a,'newsDiscuss','brief');
  await track(a,'newsFold','summary');await track(a,'newsExpand','summary');
  await track(a,'newsMatch','summary',400);await track(a,'news','private',400);
  for(const key of ['matched','ready','replies','votes'])await track(a,key,'all',400);
  await b.ask('/forum/interests',{owner:b.id,revision:0,choices:{},enabled:false},200,'PUT');
  await track(b,'news','all');
  const note=await reply(a,path,'可计入统计');
  await reply(b,path,'不计入统计');
  await poll(b,path,1);await poll(a,path,0);await poll(a,path,2);
  const join=(p,newsGame='cs2',ticketId=uuid())=>p.ask('/match/join',{ticketId,game:'cs2',mode:'casual',mic:true,community:true,news:'lead',newsGame});
  assert.equal((await report()).total.attempts,0);
  const waiting=await join(a);
  await join(a,'cs2',waiting.ticketId);
  const found=await join(b);
  const ready=(p,t)=>p.ask('/match/ready',{ticketId:t.ticketId,matchId:found.matchId});
  await ready(a,waiting);assert.equal((await report()).total.ready,0);
  await ready(b,found);
  await a.ask('/match/leave',{ticketId:waiting.ticketId});
  await join(a,'lol');
  const {total,layouts,games}=await report(1);
  assert.equal(total.news,1);assert.equal(total.newsDiscuss,1);assert.equal(total.newsMatch,1);
  assert.equal(total.votes,1);assert.equal(total.replies,1);
  assert.equal(total.attempts,1);assert.equal(total.matched,1);assert.equal(total.ready,1);
  assert.equal(layouts.summary.newsExpand,1);assert.equal(layouts.summary.newsFold,1);
  assert.equal(layouts.lead.ready,1);assert.equal(layouts.brief.newsDiscuss,1);
  assert.deepEqual(games.cs2,total);
  assert.equal((await admin.ask('/admin/community')).total.attempts,2);
  assert.ok(!JSON.stringify(await report()).includes(a.id));
  await remove(a,path,note.id);await poll(a,path,null);
  assert.equal((await report()).total.votes,0);assert.equal((await report()).total.replies,0);
});


test('shared links survive cache rotation without polluting the feed or creating topics on reads',async()=>{
  const {env,db,guest,a}=await setup();
  const start=Date.now()-7*86400000,url='https://store.steampowered.com/news/app/730/view/';
  async function refresh(i,num=i){
    const now=start+i*4*3600000;
    const feed='<item><title>Update '+num+'</title><guid isPermaLink="true">'+url+(44000+num)+'</guid><pubDate>'+
      new Date(now-1000).toUTCString()+'</pubDate></item>';
    await refreshNews(env.DB,'cs2',now,async()=>new Response(feed));
    const listed=articles(await guest.ask(root+'?game=cs2'),'cs2');
    assert.deepEqual(listed.map(article=>article.title),['Update '+num]);
    return endpoint('cs2',listed[0].topic);
  }
  const first=await refresh(0),second=await refresh(1);
  await refresh(2,1);
  const history=()=>JSON.parse(db.prepare('SELECT history FROM news_cache WHERE game=?').get(newsCacheKey('cs2')).history);
  assert.equal(history().length,1);
  assert.equal((await guest.ask(first)).article.title,'Update 0');
  assert.equal(db.prepare('SELECT count(*) n FROM news_topics').get().n,0);
  await poll(a,first,0);
  for(let i=3;i<30;i++)await refresh(i);
  assert.equal(history().length,25);
  assert.equal(new Set(history().map(item=>item.url)).size,25);
  await guest.ask(second,null,404);
  assert.equal((await guest.ask(first)).poll.counts[0],1);
});
