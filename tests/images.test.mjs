import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindings } from './site-db.mjs';
import { collectImages,imageData,saveImage } from '../worker/images.mjs';

const path=()=>'/media/'+crypto.randomUUID()+'.png';
const bytes=new Uint8Array([1,2,3]);
const pending=env=>env.DB.db.prepare('SELECT count(*) AS n FROM image_cleanup').get().n;
function seed(env) {
  env.DB.db.exec("INSERT INTO players(id,name,avatar,created,seen,login_key,password_hash) VALUES('u','u','a',0,0,'x','x')");
}
test('an interrupted upload is invisible and a later cleanup erases the orphan',async()=>{
  const env=bindings(),p=path();
  await assert.rejects(saveImage(env,p,bytes,'missing'));
  assert.ok(await env.IMAGES.get(p));
  assert.equal(await imageData(env,p),null);
  assert.equal(pending(env),1);
  env.DB.db.exec('UPDATE image_cleanup SET due=0');
  await collectImages(env);
  assert.equal(await env.IMAGES.get(p),null);
  assert.equal(pending(env),0);
});

test('failed KV deletion is retried without serving stale data or deleting referenced files',async()=>{
  const env=bindings(),p=path(),live=path();
  seed(env);
  await saveImage(env,p,bytes,'u');
  await saveImage(env,live,bytes,'u');
  env.DB.db.prepare("UPDATE players SET avatar=? WHERE id='u'").run(live);
  env.DB.db.exec('INSERT INTO image_cleanup SELECT path,0 FROM uploads');
  env.DB.db.prepare('DELETE FROM uploads WHERE path=?').run(p);
  const del=env.IMAGES.delete;
  env.IMAGES.delete=async()=>{throw Error('temporary')};
  await collectImages(env);
  assert.equal(pending(env),2);
  assert.ok(await env.IMAGES.get(p));
  assert.equal(await imageData(env,p),null);
  env.IMAGES.delete=del;
  await collectImages(env);
  assert.equal(await env.IMAGES.get(p),null);
  assert.ok(await imageData(env,live));
  assert.equal(pending(env),1);
});

test('large cleanup batches stay within the per-request KV budget',async()=>{
  const env=bindings();
  for(let i=0;i<20;i++) env.DB.db.prepare('INSERT INTO image_cleanup VALUES(?,0)').run(path());
  await collectImages(env);
  assert.equal(pending(env),4);
  await collectImages(env);
  assert.equal(pending(env),0);
});
