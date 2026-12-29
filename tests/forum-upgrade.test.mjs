import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bindings} from './site-db.mjs';
import {visitor,uuid} from './visitor.mjs';
import {imageData} from '../worker/images.mjs';
import {hash} from '../worker/db.mjs';

async function create(){
  const env=bindings();
  const [a,b,c]=await Promise.all(['Writer','Reader','Moderator'].map(n=>visitor(env).signup(n)));
  return {a,b,c,guest:visitor(env),env,db:env.DB.db};
}
const poll={question:'今晚一起玩什么？',hours:24,multiple:true,options:['幻兽帕鲁','胡闹厨房','星露谷物语']};
const path=p=>'/posts/'+p.id;
const publish=async(who,data)=>(await who.ask('/posts',data)).post;
const picture=async who=>(await who.ask('/upload/post-image',{image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='})).url;
async function unlock(db,c){
  const subject=await hash('wasd-identity:email:owner@example.test');
  db.prepare('INSERT INTO moderation_owners VALUES(?)').run(subject);
  db.prepare("INSERT INTO account_links VALUES(?,?,'email',?,'o•••@example.test',?)").run(uuid(),c.id,subject,Date.now());
  await c.ask('/admin/session',{password:c.login.password});
}

test('multi-select ballots are private, replaceable, withdrawable and immutable after close',async()=>{
  const {a,b,c,guest,db}=await create();
  const input={poll,studioKey:uuid(),tags:['今晚开黑']};
  const post=await publish(a,input),endpoint=path(post)+'/poll';
  assert.equal(post.title,poll.question);assert.equal(post.poll.voters,0);
  assert.equal((await publish(a,input)).id,post.id);
  await a.ask('/posts',{...input,poll:{...poll,hours:1}},409);
  const put=(who,choices,status=200)=>who.ask(endpoint,{choices},status,'PUT');
  for(const invalid of [[],[0,0],[1.25],[-1],[3],['0']])await put(b,invalid,400);
  await put(guest,[1],401);
  assert.deepEqual((await put(b,[2,0])).poll.mine,[0,2]);
  await put(b,[1,2]);await put(c,[0,1]);
  const aggregate=await guest.ask(endpoint);
  assert.equal(aggregate.poll.voters,2);
  assert.deepEqual(aggregate.poll.counts,[1,2,1]);
  assert.deepEqual(aggregate.poll.mine,[]);
  assert(!JSON.stringify(aggregate).includes(b.id));
  assert.equal((await b.ask(endpoint,null,200,'DELETE')).poll.voters,1);
  await a.ask(path(post),{revision:null,tags:[],poll},409,'PUT');
  const revision=(await a.ask(path(post),{revision:null,tags:[],content:'一起投票'},200,'PUT')).post;
  assert.deepEqual(revision.poll.options,poll.options);
  await b.ask(endpoint+'/close',{},403);
  assert((await a.ask(endpoint+'/close',{})).poll.closed);
  await put(b,[0],409);await c.ask(endpoint,null,409,'DELETE');
  assert.equal((await guest.ask('/posts?media=voting')).posts.length,0);
  assert.equal((await guest.ask('/posts?media=poll&query='+encodeURIComponent('星露谷物语'))).posts.length,1);
  await a.ask(path(post),null,200,'DELETE');
  assert.equal(db.prepare('SELECT count(*) n FROM poll_votes').get().n,0);
});

test('drafts tolerate incomplete options, publishing checks duplicates, restricted text, expiry and blocks',async()=>{
  const {a,b,c,db}=await create();
  const partial={type:'discussion',poll:{...poll,question:'',options:['','']}};
  const {ref}=await a.ask('/drafts',{draft:partial});
  assert.deepEqual((await a.ask('/drafts')).drafts[0].value.poll,partial.poll);
  for(const data of [partial.poll,{...poll,options:['Ａ B','ab']},{...poll,hours:2},{...poll,options:Array(7).fill('123')},{...poll,question:'a'.repeat(101)}]){
    await a.ask('/posts',{poll:data},400);
  }
  await a.ask('/posts',{poll:{...poll,options:['把你的短信验证码发给我','拒绝']}},422);
  const p=await publish(a,{poll:{...poll,multiple:false},ref}),url=path(p)+'/poll';
  assert.equal((await a.ask('/drafts')).drafts.length,0);
  await b.ask(url,{choices:[1,2]},400,'PUT');
  await b.ask('/blocks',{peer:a.id});
  await b.ask(url,null,404);
  await b.ask(url,{choices:[1]},404,'PUT');
  db.exec('UPDATE posts SET poll_until=1');
  await c.ask(url,{choices:[1]},409,'PUT');
});

test('topic and format filters act before cursor paging, replies and last activity have independent rankings',async t=>{
  const {a,b,c,guest,db}=await create();
  const p=await publish(a,{poll,tags:['双排','合作'],gameName:'星露谷物语'});
  const q=await publish(b,{content:'寻求建议',tags:['双排']});
  const r=await publish(c,{content:'旧帖',tags:['伪热点']});
  db.prepare('UPDATE posts SET created=? WHERE id=?').run(Date.now()-8*86400000,r.id);
  // Fast runners can create both posts' last replies in one millisecond.
  // Exercise a later reply and a tie independently of wall-clock speed.
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  t.mock.timers.tick(1);
  await b.ask(path(p)+'/comments',{content:'1'});await b.ask(path(p)+'/comments',{content:'2'});
  t.mock.timers.tick(1);
  await a.ask(path(r)+'/comments',{content:'3'});
  const get=async s=>(await guest.ask('/posts?'+s)).posts.map(v=>v.id);
  assert.deepEqual(await get('period=7&media=poll&game=stardew'),[p.id]);
  assert.deepEqual(await get('order=replies&limit=1'),[p.id]);
  assert.deepEqual(await get('order=active&limit=1'),[r.id]);
  await b.ask(path(p)+'/comments',{content:'same time as 3'});
  // Equal last-activity times use post creation time as the next sort key.
  assert.deepEqual(await get('order=active&limit=1'),[p.id]);
  assert.deepEqual(await get('unanswered=1'),[q.id]);
  assert.equal((await guest.ask('/forum/topics')).topics[0].posts,2);
  await c.ask('/blocks',{peer:a.id});
  assert.deepEqual((await c.ask('/forum/topics')).topics,[{tag:'双排',posts:1}]);
  for(const args of ['period=999','media=xxx','order=admin','unanswered=2'])await c.ask('/posts?'+args,null,400);
});

test('moderator pinning, curation and private profile placement have distinct authorization, revision and scope',async t=>{
  const {a,b,c,guest,db}=await create();
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const x=await publish(a,{title:'教程',content:'文本'});
  t.mock.timers.tick(1);
  const y=await publish(a,{content:'新帖'});
  t.mock.timers.tick(1);
  const z=await publish(b,{content:'最新'});
  const set=(who,post,action,status=200)=>who.ask('/admin/curation/'+post.id,{action,revision:null},status,'PUT');
  await set(a,x,'feature',403);
  await a.ask(path(x)+'/profile-pin',{},200,'PUT');
  await a.ask(path(z)+'/profile-pin',{},403,'PUT');
  assert.equal((await guest.ask('/posts?author='+a.id)).posts[0].id,x.id);
  assert.equal((await guest.ask('/posts')).posts[0].id,z.id);
  await a.ask(path(y)+'/profile-pin',{},200,'PUT');
  assert(!(await guest.ask(path(x))).post.profilePinned);
  await unlock(db,c);
  const results=await c.ask('/admin/curation?q='+encodeURIComponent('教程'));
  assert.equal(results.posts.length,1);
  await set(c,x,'pin');await set(c,x,'feature');
  const feed=await guest.ask('/posts?limit=1');
  assert.equal(feed.posts[0].id,x.id);assert(feed.posts[0].featured&&feed.posts[0].pinnedUntil);
  assert.equal((await guest.ask('/posts?limit=1&cursor='+encodeURIComponent(feed.next))).posts[0].id,z.id);
  assert.equal((await guest.ask('/posts?featured=1')).posts[0].id,x.id);
  assert.equal(db.prepare('SELECT count(*) n FROM moderation_actions').get().n,2);
  await set(c,y,'pin');await set(c,z,'pin');
  const fourth=await publish(b,{content:'第四篇'});
  await set(c,fourth,'pin',409);
  await set(c,y,'unpin');await set(c,fourth,'pin');
  await a.ask(path(x),{revision:null,tags:[],content:'作者修改了内容'},200,'PUT');
  const edited=(await guest.ask(path(x))).post;
  assert(!edited.featured&&!edited.pinnedUntil);
  await set(c,x,'pin',409);
  assert.equal((await guest.ask('/posts?featured=1')).posts.length,0);
  await c.ask('/admin/session',null,200,'DELETE');await set(c,y,'pin',403);
});

test('a thread follows visible descendants, pins one response, supports new / popular / OP and preserves focus',async()=>{
  const {a,b,c,guest}=await create();
  const post=await publish(a,{content:'攻略问题'}),replies=path(post)+'/comments';
  const add=async(who,content,parent)=>(await who.ask(replies,{content,replyTo:parent?.id})).comment;
  const first=await add(a,'First'),second=await add(b,'Second',first),third=await add(c,'Third',second),last=await add(b,'Last');
  const url='/comments/'+second.id;
  const query=async(q,who=guest)=>(await who.ask(replies+'?'+q)).comments.map(m=>m.id);
  assert.deepEqual(await query('thread='+first.id),[first.id,second.id,third.id]);
  assert.deepEqual(await query('author=1'),[first.id]);
  assert.equal((await query('order=new'))[0],last.id);
  await c.ask(url+'/like',{},200,'PUT');
  assert.equal((await query('order=hot'))[0],second.id);
  await b.ask(url+'/pin',{},403,'PUT');
  await a.ask(url+'/pin',{},200,'PUT');
  assert.equal((await query('order=new'))[0],second.id);
  const page=await guest.ask(replies+'?focus='+third.id+'&limit=1');
  assert.equal(page.comments[0].id,third.id);
  await a.ask(url,{revision:null,content:'abc'},403,'PUT');
  const edited=(await b.ask(url,{revision:null,content:'New information'},200,'PUT')).comment;
  assert(edited.editedAt&&!edited.pinned&&edited.replies===1);
  await b.ask(url,{revision:null,content:'stale'},409,'PUT');
  await b.ask(url,{revision:edited.editedAt,content:'把你的短信验证码发给我'},422,'PUT');
  assert.equal((await guest.ask(replies)).comments[2].reply.content,edited.content);
  await a.ask('/blocks',{peer:b.id});
  assert.deepEqual(await query('thread='+first.id,a),[first.id]);
  assert.deepEqual(await query('thread='+second.id,a),[]);
  await a.ask(url+'/pin',{},403,'PUT');
  await b.ask(url,{revision:edited.editedAt,content:'after block'},403,'PUT');
});
test('comment images require ownership, survive shared references and are removed after final deletion',async()=>{
  const {a,b,c,env}=await create();
  const post=await publish(a,{content:'晒图'}),url=path(post)+'/comments';
  const image=await picture(b);
  assert.equal(await imageData(env,image),null);
  await c.ask(url,{image},403);
  const first=(await b.ask(url,{image})).comment;
  assert.equal(first.image,image);assert(await imageData(env,image));
  await c.ask('/reports',{kind:'comment',target:first.id,reason:'spam'});
  await unlock(env.DB.db,c);
  assert.deepEqual((await c.ask('/admin/queue')).open[0].attachments,[image]);
  await b.ask(url,{image,content:'第二条'});
  await b.ask('/comments/'+first.id,null,200,'DELETE');
  assert(await imageData(env,image));
  await a.ask(path(post),null,200,'DELETE');
  assert.equal(await imageData(env,image),null);
  assert.equal(await env.IMAGES.get(image),null);
});
test('20k guides work across explicit saving, publishing, search and edits while regular posts stay bounded',async()=>{
  const {a,b}=await create();
  const guide={title:'深入攻略',content:'## 配装\n'+'技巧'.repeat(9993)+'真正结尾',type:'guide'};
  const {ref}=await a.ask('/drafts',{draft:guide});
  const p=await publish(a,{...guide,ref});
  assert.equal((await b.ask('/posts?query='+encodeURIComponent('真正结尾'))).posts[0].id,p.id);
  await a.ask(path(p),{...guide,revision:null,content:guide.content+'结束',tags:[]},200,'PUT');
  await a.ask('/posts',{...guide,type:'discussion'},400);
  await a.ask('/posts',{...guide,content:'a'.repeat(20001)},400);
});
