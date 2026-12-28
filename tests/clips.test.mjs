import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import app from '../worker/app.mjs';
import {clipLimit,prepareClip} from '../worker/clip.mjs';
import {collectImages,playerBudget,clipBudget} from '../worker/images.mjs';
import {bindings} from './site-db.mjs';
import {root,uuid,visitor} from './visitor.mjs';

const original=await readFile(new URL('./fixtures/short.mp4',import.meta.url));
const fixture=async()=>{
  const env=bindings(),a=await visitor(env).signup('Editor'),b=await visitor(env).signup('Viewer');
  const upload=(actor=a,body=original,extra={})=>app.fetch(new Request(root+'/api/1/upload/clip',{
    method:'POST',headers:{origin:root,'content-type':'video/mp4',cookie:actor.cookie(),...extra},body
  }),env);
  const video=(path,actor=visitor(env),range='',method='GET')=>app.fetch(new Request(root+path,{
    headers:{cookie:actor.cookie(),...(range&&{range})},method
  }),env);
  return {env,db:env.DB.db,a,b,upload,video};
};
test('clips are private until publication, then support seek requests, HEAD and revocation',async()=>{
  const {env,a,b,upload,video}=await fixture();
  assert.equal((await upload(visitor(env))).status,401);
  assert.equal((await upload(a,original,{origin:'https://outside.test'})).status,403);
  assert.equal((await upload(a,original,{'content-type':'application/json'})).status,415);
  assert.equal((await upload(a,Buffer.from('text'))).status,415);
  const response=await upload();
  assert.equal(response.status,200);
  const {url,seconds}=await response.json();
  assert.match(url,/\.mp4$/);assert.equal(seconds,1);
  assert.equal((await video(url,b,'bytes=0-1')).status,404);
  assert.equal((await video(url)).status,404);
  assert.equal((await video(url,a)).status,200);
  await b.ask('/posts',{videoUrl:url},403);
  await a.ask('/posts',{images:[url]},400);
  await a.ask('/posts',{videoUrl:'/media/'+uuid()+'.mp4'},403);
  const {post}=await a.ask('/posts',{type:'highlight',videoUrl:url});
  assert.equal(post.videoUrl,url);
  const raw=await video(url),file=Buffer.from(await raw.arrayBuffer());
  assert.equal(raw.headers.get('content-type'),'video/mp4');
  assert.equal(raw.headers.get('accept-ranges'),'bytes');
  assert.equal(raw.headers.get('x-content-type-options'),'nosniff');
  assert(file.length===original.length&&!file.includes('remove-private-location'));
  for(const [range,start,end] of [['0-1',0,1],['-25',file.length-25,file.length-1],['10-',10,file.length-1],['5-888888',5,file.length-1]]){
    const segment=await video(url,b,'bytes='+range);
    assert.equal(segment.status,206);
    assert.equal(segment.headers.get('content-range'),`bytes ${start}-${end}/${file.length}`);
    assert.deepEqual(Buffer.from(await segment.arrayBuffer()),file.subarray(start,end+1));
  }
  const meta=await video(url,b,'','HEAD');
  assert.equal(meta.status,200);assert.equal(meta.headers.get('content-length'),String(file.length));
  assert.equal((await meta.arrayBuffer()).byteLength,0);
  for(const bad of ['bytes=-0','bytes=4-1','bytes=999999-','bytes=0-2,4-5','bytes=-','foo'])assert.equal((await video(url,b,bad)).status,416);
  assert.equal((await b.ask('/posts?media=video')).posts.length,1);
  await b.ask('/reports',{kind:'post',target:post.id,reason:'spam'});
  assert.deepEqual(JSON.parse(env.DB.db.prepare('SELECT attachments FROM reports').get().attachments),[url]);
  await a.ask('/posts/'+post.id,null,200,'DELETE');
  assert.equal((await video(url,a)).status,404);assert.equal(await env.IMAGES.get(url),null);
});
test('a separate saved draft protects its short clip after an edit, then expires privately',async()=>{
  const {env,db,a,b,video,upload}=await fixture();
  const {url}=await (await upload()).json();
  const draft={type:'highlight',videoUrl:url,title:'Preview'};
  await b.ask('/drafts',{draft},403);
  await a.ask('/drafts',{draft});
  const {post}=await a.ask('/posts',{...draft,content:'Moment'});
  const item={revision:null,title:'Title',content:'Edited',tags:[],attachments:{images:[],videoUrl:'https://example.org/view'}};
  await a.ask('/posts/'+post.id,item,200,'PUT');
  assert.equal((await video(url,b)).status,404);
  assert.equal((await video(url,a)).status,200);
  db.exec('UPDATE draft_images SET expires=0;UPDATE post_drafts SET expires=0');
  await collectImages(env);
  assert.equal((await video(url,a)).status,404);assert.equal(await env.IMAGES.get(url),null);
});
test('file and account limits, total capacity, daily and hourly throttles reject safely',async()=>{
  const {db,a,b,upload}=await fixture();
  assert.equal((await upload(a,Buffer.alloc(clipLimit+1))).status,413);
  db.prepare('INSERT INTO uploads(path,player,created,clip_bytes) VALUES(?,?,1,?)').run('/media/'+uuid()+'.mp4',a.id,playerBudget);
  assert.equal((await upload(a)).status,507);
  db.prepare('UPDATE uploads SET clip_bytes=?').run(clipBudget);
  assert.equal((await upload(b)).status,507);
  db.exec('UPDATE uploads SET clip_bytes=1');
  assert.equal((await upload(b)).status,200);
  assert.equal((await upload(b)).status,200);
  assert.equal((await upload(b)).status,429);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM uploads').get().n,3);
});
test('bounded MP4 validation rejects fabricated, external, truncated, very long and non-H264 inputs',()=>{
  const invalid=file=>assert.throws(()=>prepareClip(file),e=>e.status===415||e.status===413);
  invalid(Buffer.alloc(clipLimit+1));
  for(let n=0;n<original.length;n+=41)invalid(Buffer.from(original.subarray(0,n)));
  for(const [field,offset,value] of [['mvhd',20,92000],['mvhd',16,0],['stts',16,10000000],['url ',4,0],
    ['stco',12,1],['stsz',12,3000000],['avc1',0,0],['ftyp',0,0],['moov',-4,0xffffffff],['mdat',-4,2]]){
    const bad=Buffer.from(original);
    const index=field==='avc1'?bad.lastIndexOf(field):bad.indexOf(field);
    assert(index>=0);bad.writeUInt32BE(value,index+offset);invalid(bad);
  }
});

test('daily attempts include failed formats and reset independently of the hourly limiter',async()=>{
  const {db,a,upload}=await fixture();
  // Simulate different hourly windows without changing the daily counters.
  const {hash}=await import('../worker/db.mjs');
  const key=await hash('clip/'+a.id+':'+Math.floor(Date.now()/3600000));
  for(let i=0;i<8;i++){
    db.prepare('DELETE FROM limits WHERE bucket=?').run(key);
    assert.equal((await upload(a,Buffer.from('invalid'))).status,415);
  }
  db.prepare('DELETE FROM limits WHERE bucket=?').run(key);
  assert.equal((await upload()).status,429);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM uploads').get().n,0);
});
test('HTTPS video links remain available, local paths cannot be forged and links cannot embed credentials',async()=>{
  const {a}=await fixture();
  for(const videoUrl of ['javascript:void(0)','/other/movie.mp4','http://example.test/movie','https://name:secret@example.test/clip']){
    await a.ask('/posts',{videoUrl},400);
  }
  const {post}=await a.ask('/posts',{type:'highlight',videoUrl:'https://example.org/watch?v=123'});
  assert.equal(post.videoUrl,'https://example.org/watch?v=123');
});
