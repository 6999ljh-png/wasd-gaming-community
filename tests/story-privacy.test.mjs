import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import app from '../worker/app.mjs';
import {bindings} from './site-db.mjs';
import {root,uuid,visitor} from './visitor.mjs';
import {collectImages} from '../worker/images.mjs';

const api='/forum/stories';
const original=await readFile(new URL('./fixtures/short.mp4',import.meta.url));
const connect=async(a,b)=>{
  const {requestId}=await a.ask('/friends/add',{friendId:b.id});
  await b.ask('/friends/requests/'+requestId,{action:'accept'});
};
async function fixture(){
  const env=bindings();
  const [a,b,c]=await Promise.all(['冬青','小夜','北风'].map(n=>visitor(env).signup(n)));
  await connect(a,b);await connect(c,a);
  const file=(path,user,range='',method='GET')=>app.fetch(new Request(root+path,{
    headers:{cookie:user?.cookie()||'',...(range&&{range})},method
  }),env);
  const clip=async()=> (await (await app.fetch(new Request(root+'/api/1/upload/clip',{
    method:'POST',headers:{origin:root,'content-type':'video/mp4',cookie:a.cookie()},body:original
  }),env)).json()).url;
  return {a,b,c,anon:visitor(env),db:env.DB.db,env,file,clip};
}
const compose=(a,contacts,scope='selected')=>({owner:a.id,studioKey:uuid(),scope,viewers:contacts.map(x=>x.id),
  content:'海岛专属集合口令',gameName:'CS2',tags:['队友']});
const detail=async(p,id,status=200)=>(await p.ask(api+'/'+encodeURIComponent(id),undefined,status)).post;
const stories=async(p)=>(await p.ask('/friends')).stories;
const read=(p,ids)=>p.ask(api+'/read',{owner:p.id,ids},200,'PUT');
const remove=(p,id,code=200)=>p.ask(api+'/'+id,{owner:p.id},code,'DELETE');
const controls=(p,revision,data,status=200)=>p.ask(api+'/options',{owner:p.id,revision,...data},status,'PUT');
const pic=async user=>(await user.ask('/upload/post-image',{image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='})).url;
const dm=(p,a,story)=>({owner:p.id,id:uuid(),content:'收到，马上到',recipientId:a.id,story});

test('selected recipients can see the moment and its media but guests, excluded friends and public feeds cannot',async()=>{
  const {a,b,c,anon,db,file}=await fixture();
  const image=await pic(a),draft={...compose(a,[b]),images:[image]};
  await anon.ask(api,draft,401);
  await b.ask(api,draft,403);
  const {id}=await a.ask(api,draft);
  assert.match(id,/^moment:/);
  assert.equal((await a.ask(api,draft)).id,id);
  await a.ask(api,{...draft,scope:'friends',viewers:[b.id,c.id]},409);
  await a.ask('/posts',draft,400);
  await a.ask('/posts',{studioKey:draft.studioKey,content:draft.content},409);
  assert.deepEqual((await detail(a,id)).audience,[b.id]);
  const saved=await detail(b,id);
  assert.equal(saved.visibility,'selected');
  assert.equal(saved.content,draft.content);
  assert(!('audience' in saved));
  assert.deepEqual((await stories(a)).items.map(x=>x.id),[id]);
  assert.deepEqual((await stories(b)).items.map(x=>x.id),[id]);
  assert.deepEqual((await stories(c)).items,[]);
  assert(!JSON.stringify(await stories(b)).includes(draft.content));
  await detail(anon,id,401);await detail(c,id,404);
  await c.ask('/messages/send',dm(c,a,id),403);
  await remove(c,id,404);
  await read(c,[id]);
  assert.equal(db.prepare('SELECT sum(seen) AS n FROM story_grants').get().n,0);
  for(const viewer of [a,b,c,anon]){
    for(const order of ['latest','discover']){
      assert.equal((await viewer.ask('/posts?order='+order)).posts.length,0);
    }
    await viewer.ask('/posts/'+id,undefined,404);
    const res=await file(image,viewer);
    assert.equal(res.status,viewer===a||viewer===b?200:404);
    if(res.ok)assert.match(res.headers.get('cache-control'),/no-store/);
  }
  await a.ask('/posts',{content:'公开贴',images:[image]},403);
  await a.ask('/users/'+a.id+'/profile',{avatar:image,bio:'',name:'冬青',gamePreferences:[]},403,'PUT');
  assert.equal(db.prepare('SELECT count(*) n FROM posts').get().n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM post_search').get().n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM notices').get().n,0);
  assert.equal((await file(image,b)).status,200);
});

test('private clips require a current grant for every read, range and HEAD after mute, unfriend, re-add and expiry',async()=>{
  const {a,b,c,env,clip,db,file}=await fixture();
  const url=await clip();
  const {id}=await a.ask(api,{...compose(a,[b,c],'friends'),videoUrl:url});
  for(const who of [a,b,c]){
    assert.equal((await file(url,who,'bytes=0-15')).status,206);
    assert.equal((await file(url,who,'','HEAD')).status,200);
  }
  assert.equal((await file(url,null,'bytes=0-3')).status,404);
  db.prepare("INSERT INTO restrictions VALUES(?,'ban',?)").run(b.id,Date.now()+60000);
  assert.equal((await file(url,b)).status,404);
  db.exec('DELETE FROM restrictions');
  await b.ask('/friends/'+a.id,undefined,200,'DELETE');
  await detail(b,id,404);
  assert.equal((await file(url,b,'bytes=0-3')).status,404);
  await connect(a,b);
  await detail(b,id,404);
  assert.equal((await file(url,b,'','HEAD')).status,404);
  assert.equal((await file(url,c)).status,200);
  await c.ask('/blocks',{peer:a.id});
  assert.equal((await file(url,c)).status,404);
  const stranger=await visitor(env).signup('新伙伴');
  await connect(stranger,a);
  await detail(stranger,id,404);
  const past=Date.now()-72*3600000;
  db.prepare('UPDATE private_stories SET created=? WHERE id=?').run(past,id);
  await detail(a,id,404);
  assert.equal((await file(url,a)).status,404);
  db.prepare('UPDATE draft_images SET expires=0 WHERE path=?').run(url);
  await collectImages(env);
  assert.equal(db.prepare('SELECT count(*) n FROM private_stories').get().n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM uploads WHERE path=?').get(url).n,0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('private reactions, mixed read-all and private replies stay scoped, and withdrawing removes access without deleting the reply',async()=>{
  const {a,b,c,db,file}=await fixture();
  const image=await pic(a),draft={...compose(a,[b,c],'friends'),images:[image]};
  const {id}=await a.ask(api,draft);
  const {post}=await a.ask('/posts',{content:'周末开黑'});
  const heart=(user,liked,status=200)=>user.ask(api+'/'+id+'/heart',{owner:user.id,liked},status,'PUT');
  await heart(a,true,404);
  assert.deepEqual(await heart(b,true),{isLiked:true,likes:1});
  assert.deepEqual(await heart(b,true),{isLiked:true,likes:1});
  assert.equal((await detail(a,id)).likes,1);
  assert.deepEqual((await detail(c,id)).likedBy,[]);
  assert.deepEqual((await detail(b,id)).likedBy,[b.id]);
  assert((await stories(c)).items.every(x=>!x.seen));
  await read(c,[post.id,id]);
  assert((await stories(c)).items.every(x=>x.seen));
  assert.equal((await detail(b,post.id)).likes,0);
  const payload=dm(b,a,id);
  assert.deepEqual((await b.ask('/messages/send',payload)).message.story,{id,private:true});
  await b.ask('/messages/send',payload);
  const inbox=()=>a.ask('/messages/'+b.id);
  assert.equal((await inbox()).messages.length,1);
  assert(!JSON.stringify(await inbox()).includes(draft.content));
  await remove(a,id);
  for(const p of [a,b,c]){
    await detail(p,id,404);
    assert.equal((await file(image,p)).status,404);
  }
  await a.ask(api,draft,409);
  await heart(c,true,404);
  await b.ask('/messages/send',dm(b,a,id),403);
  assert.equal((await inbox()).messages[0].story,undefined);
  assert.equal((await inbox()).messages[0].content,payload.content);
  assert.equal(db.prepare('SELECT count(*) n FROM story_grants').get().n,0);
  assert.equal(db.prepare('SELECT content FROM private_stories').get().content,'');
});

test('notification preferences stay private and revision-checked. Restrictions revoke grants without restoring them later',async()=>{
  const {a,b,c,anon,file}=await fixture();
  const image=await pic(a);
  const {id}=await a.ask(api,{...compose(a,[b,c],'friends'),images:[image]});
  const set=(viewer,revision,peer,mode,limited=false,code=200)=>controls(viewer,revision,{peer:peer.id,mode,limited},code);
  await controls(anon,0,{alerts:'stars'},401);
  await controls(a,0,{alerts:'none'},400);
  await controls(a,0,{owner:b.id,alerts:'off'},403);
  await set(c,0,b,'star',false,409);
  await set(b,0,a,'star');
  await controls(b,1,{alerts:'stars'});
  assert.deepEqual((await stories(b)).options,{alerts:'stars',revision:2,contacts:[{peer:a.id,mode:'star',limited:false}]});
  assert.deepEqual((await stories(a)).options.contacts,[]);
  await set(b,2,a,'quiet');
  assert.equal((await detail(b,id)).content,'海岛专属集合口令');
  await set(b,3,a,'hidden');
  await detail(b,id,404);assert.equal((await file(image,b)).status,404);
  await set(b,4,a,'normal');
  assert.equal((await file(image,b)).status,200);
  await set(a,0,b,'normal',true);
  await set(a,0,b,'star',false,409);
  await detail(b,id,404);assert.equal((await file(image,b)).status,404);
  assert.equal((await file(image,c)).status,200);
  await a.ask(api,compose(a,[b,c]),409);
  await set(a,1,b,'normal');
  await detail(b,id,404);
  assert.equal((await file(image,b)).status,404);
  const fresh=await a.ask(api,compose(a,[b]));
  assert.equal((await detail(b,fresh.id)).content,'海岛专属集合口令');
  await set(b,5,a,'star');
  await a.ask('/friends/'+b.id,undefined,200,'DELETE');
  assert.deepEqual((await stories(b)).options.contacts,[]);
  await controls(b,6,{alerts:'off'},409);
});

test('a solo private story stays manageable without contacts, invalid recipients, public files and muted posts fail closed',async()=>{
  const {a,b,c,env,db}=await fixture();
  const solo=await visitor(env).signup('独行者');
  const draft=compose(solo,[],'self');
  const {id}=await solo.ask(api,draft);
  assert.deepEqual((await stories(solo)).items.map(i=>i.id),[id]);
  assert.deepEqual((await detail(solo,id)).audience,[]);
  await detail(a,id,404);
  await solo.ask(api,compose(solo,[a]),409);
  await a.ask(api,compose(a,[]),400);
  await a.ask(api,compose(a,[b],'self'),400);
  await a.ask(api,compose(a,[b,b]),400);
  await a.ask(api,{...compose(a,[b]),videoUrl:'https://example.test/clip'},400);
  const image=await pic(a);
  await a.ask('/posts',{images:[image],content:'公开'});
  await a.ask(api,{...compose(a,[c]),images:[image]},409);
  db.prepare("INSERT INTO restrictions VALUES(?,'mute',?)").run(a.id,Date.now()+60000);
  await a.ask(api,compose(a,[b]),423);
  await remove(solo,id);
});

test('the private management list belongs only to the author and pages beyond the 240-story tray',async()=>{
  const {a,b,anon,db}=await fixture();
  const before=Date.now();
  const {id:oldest}=await a.ask(api,compose(a,[b]));
  db.prepare('UPDATE private_stories SET created=? WHERE id=?').run(before-20000,oldest);
  const add=db.prepare(`INSERT INTO private_stories(id,author,studio_key,digest,scope,game,content,images,video,tags,created)
    VALUES(?,?,?,'','self','','手记','[]','','[]',?)`);
  for(let i=0;i<244;++i)add.run('moment:'+uuid(),a.id,uuid(),before);
  const stale='moment:'+uuid();
  add.run(stale,a.id,uuid(),before-72*3600000);
  const listing=api+'/own';
  await anon.ask(listing,undefined,401);
  await a.ask(listing+'?before=invalid',undefined,400);
  assert.equal((await stories(a)).items.length,240);
  assert(!(await stories(a)).items.some(i=>i.id===oldest));
  assert.deepEqual((await b.ask(listing+'?owner='+a.id)).items,[]);
  const all=[];
  let cursor='';
  do {
    const page=await a.ask(listing+(cursor?'?before='+encodeURIComponent(cursor):''));
    assert.equal(page.owner,a.id);
    assert(page.items.length>0&&page.items.length<=40);
    all.push(...page.items.map(i=>i.id));
    cursor=page.next;
    assert(all.length<=245);
  }while(cursor);
  assert.equal(new Set(all).size,245);
  assert(!all.includes(stale));
  assert.equal(all.at(-1),oldest);
  await remove(a,oldest);
  await detail(a,oldest,404);
  await detail(b,oldest,404);
});

test('the draft box, post edits, comments and private attachments cannot claim one another’s media',async()=>{
  const {a,b,c,db,file}=await fixture();
  const reserved=await pic(a),image=await pic(a);
  const draft={type:'discussion',content:'留在草稿箱里',images:[reserved]};
  const {ref}=await a.ask('/drafts',{draft});
  await a.ask(api,{...compose(a,[b]),images:[reserved]},409);
  assert.equal((await file(reserved,b)).status,404);
  const {id}=await a.ask(api,{...compose(a,[b]),images:[image]});
  const {post}=await a.ask('/posts',{content:'公共讨论'});
  await a.ask('/drafts',{ref,draft:{...draft,images:[image]}},403);
  await a.ask('/drafts',{draft:{...draft,images:[image]}},403);
  await a.ask('/posts/'+post.id+'/comments',{image},403);
  await a.ask('/posts/'+post.id,{type:'discussion',title:'',content:'加张图',revision:null,tags:[],attachments:{images:[image]}},403,'PUT');
  assert.deepEqual((await a.ask('/drafts')).drafts[0].value.images,[reserved]);
  assert.deepEqual((await c.ask('/posts/'+post.id)).post.images,[]);
  assert.equal((await file(image,c)).status,404);
  assert.equal((await file(image,b)).status,200);
  assert.equal(db.prepare('SELECT private_story FROM uploads WHERE path=?').get(image).private_story,id);
  assert.equal(db.prepare('SELECT count(*) n FROM comments').get().n,0);
});
