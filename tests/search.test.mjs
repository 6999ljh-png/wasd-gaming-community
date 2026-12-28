import assert from 'node:assert/strict';
import {test} from 'node:test';
import {bindings} from './site-db.mjs';
import {uuid,visitor} from './visitor.mjs';
import {indexHistory} from '../worker/post-search.mjs';

function fill(env,author,count=530) {
  const sql=env.DB.db.prepare(`INSERT INTO posts(id,author,category,game,title,content,images,tags,video,created)
    VALUES(?,?,'discussion','原神',?,?,'[]','["互助"]','',?)`);
  const keys=[];
  for(let n=0;n<count;n++){
    const key='post:'+uuid();
    sql.run(key,author,'社区话题 '+n,n?'欢迎一起玩':'古老的测试文本 SteamDeck 一起玩',Math.floor(n/4)+100);
    keys.push(key);
  }
  return keys;
}
const join=(s,next)=>s+(s.includes('?')?'&':'?')+'cursor='+encodeURIComponent(next);
async function collect(client,path){
  let cursor=null;
  const ids=[];
  do{
    const {posts,next}=await client.ask(cursor?join(path,cursor):path);
    assert(posts.length<=24);
    ids.push(...posts.map(p=>p.id));
    cursor=next;
    if(ids.length>2000)throw Error('Repeating page');
  }while(cursor);
  assert.equal(new Set(ids).size,ids.length);
  return ids;
}
test('a small first page can reach 530 posts with ties, historic text and direct links beyond the previous cap',async()=>{
  const env=bindings(),a=await visitor(env).signup('A'),b=visitor(env),ids=fill(env,a.id);
  const initial=await b.ask('/posts');
  assert.equal(initial.posts.length,8);
  assert(initial.next);
  assert.deepEqual((await b.ask('/posts?query=古老的测试文本')).posts.map(p=>p.id),[ids[0]]);
  await indexHistory(env.DB);
  await indexHistory(env.DB);
  assert.equal(env.DB.db.prepare('SELECT count(*) n FROM post_search').get().n,530);
  const found=await b.ask('/posts?query='+encodeURIComponent('古老的 SteamDECK'));
  assert.deepEqual(found.posts.map(p=>p.id),[ids[0]]);
  assert.equal((await b.ask('/posts/'+ids[0])).post.id,ids[0]);
  assert.equal((await b.ask('/posts?query=古老')).posts.length,1);
  assert.equal((await b.ask('/posts?query=古')).posts.length,1);
  assert.equal((await b.ask('/posts?query=互助')).posts.length,8);
  assert.deepEqual(new Set(await collect(b,'/posts?limit=24&game=原神')),new Set(ids));
  assert.equal((await b.ask('/forum/counts')).counts[0].n,530);
  const next=await b.ask(join('/posts',initial.next));
  await a.ask('/posts',{title:'插入新帖子',content:'testing'});
  assert.deepEqual((await b.ask(join('/posts',initial.next))).posts.map(p=>p.id),next.posts.map(p=>p.id));
  await b.ask('/posts?cursor=invalid',null,400);
  await b.ask('/posts?limit=80',null,400);
  await b.ask('/posts?category=unknown',null,400);
  await b.ask('/posts?saved=1',null,401);
  await b.ask('/posts?query='+encodeURIComponent('" OR * "'));
  await a.ask('/posts/'+ids[0],null,200,'DELETE');
  assert.equal((await b.ask('/posts?query=SteamDeck')).posts.length,0);
  assert.equal(env.DB.db.prepare('SELECT count(*) n FROM post_search WHERE post=?').get(ids[0]).n,0);
});
test('search, game counts, tag, saved and popular pages reapply blocking and remove deleted authors from the index',async()=>{
  const env=bindings(),a=await visitor(env).signup('A'),b=await visitor(env).signup('B'),guest=visitor(env);
  const ids=fill(env,a.id,13);
  await indexHistory(env.DB);
  const {post}=await a.ask('/posts',{title:'Testing',content:'new post body',tags:['squad'],gameName:'CS2',type:'team'});
  await b.ask('/posts/'+ids[0]+'/comments',{content:'wow'});
  await b.ask('/bookmarks/'+post.id,{});
  assert.equal((await b.ask('/posts?order=popular&limit=2')).posts[0].id,ids[0]);
  assert.equal((await collect(b,'/posts?order=popular&limit=2')).length,14);
  const paths=['/posts?query=squad','/posts?tag=squad','/posts?game=cs2','/posts?category=team','/posts?saved=1'];
  for(const path of paths)assert.deepEqual((await b.ask(path)).posts.map(p=>p.id),[post.id]);
  await b.ask('/blocks',{peer:a.id});
  for(const path of paths)assert.equal((await b.ask(path)).posts.length,0);
  assert.equal((await b.ask('/forum/counts')).counts.length,0);
  await b.ask('/posts/'+post.id,null,404);
  assert.equal((await guest.ask('/posts?query=testing')).posts.length,1);
  await a.ask('/account',{confirm:a.id,password:a.login.password},200,'DELETE');
  assert.equal(env.DB.db.prepare('SELECT count(*) n FROM post_search').get().n,0);
});
