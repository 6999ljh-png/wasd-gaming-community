import {test} from 'node:test';
import {constants} from 'node:sqlite';
import assert from 'node:assert/strict';
import {bindings} from './site-db.mjs';
import {credentials,visitor,enableFactor,protectedEnv} from './account-client.mjs';
import {vaultFixture} from './vault-fixture.mjs';
import {migrations,planOf} from '../deploy/migrations.mjs';
import {migrate} from '../worker/managed-db.mjs';
import {archive,checkBinding,latestArchive,recheck} from '../worker/vault.mjs';
import {restoreEmpty} from '../deploy/restore-empty.mjs';

const plan=planOf(await migrations());
test('encrypted recovery to isolated D1 preserves data, ownership and 2FA but discards sessions and grants',async()=>{
  const {env,store}=await vaultFixture(),a=visitor(env),b=visitor(env);
  const {id}=await a.ask('/session/signup',credentials);
  const originalNumber=(await a.ask('/auth/user')).user.wasdNumber;
  assert.match(originalNumber,/^[1-9]\d{7}$/);
  const friend=await b.ask('/session/signup',{...credentials,email:'friend01',name:'Friend'});
  const {requestId}=await a.ask('/friends/add',{friendId:friend.id});
  await b.ask('/friends/requests/'+requestId,{action:'accept'});
  const {post}=await a.ask('/posts',{title:'Local rehearsal',content:'Sample title and text'});
  await b.ask('/posts/'+post.id+'/comments',{content:'Fixture reply'});
  await b.ask('/messages/send',{id:crypto.randomUUID(),owner:friend.id,recipientId:id,story:post.id,content:'Private reply'});
  await b.ask('/forum/stories/read',{owner:friend.id,ids:[post.id]},200,{},'PUT');
  assert.equal(env.DB.db.prepare('SELECT count(*) n FROM story_reads').get().n,1);
  await a.ask('/forum/stories/options',{owner:id,peer:friend.id,mode:'star',limited:false,revision:0},200,{},'PUT');
  const restricted=await a.ask('/forum/stories',{owner:id,scope:'selected',viewers:[friend.id],
    content:'Temporary and private',studioKey:crypto.randomUUID()});
  await b.ask('/messages/send',{id:crypto.randomUUID(),owner:friend.id,recipientId:id,story:restricted.id,content:'Durable reply'});
  await a.ask('/users/'+id+'/duo-ranks/lol',{rank:'gold'},200,{},'PUT');
  const {codes}=await enableFactor(a);
  const original=await archive(env,'manual','1'.repeat(40));
  assert(original.checked);
  const latest=await latestArchive(env),{key}=latest;
  assert.equal(store.get(key).expirationTtl,7*86400);
  assert.equal((await recheck(env)).verified,true);
  const raw=Buffer.from(store.get(key).bytes);
  assert(!raw.includes(post.title)&&!raw.includes(friend.id));
  const target=bindings({empty:true});
  const restored=await restoreEmpty(env,target.DB,key,plan);
  assert.equal(restored.rows,original.rows);
  const db=target.DB.db;
  assert.equal(db.prepare('SELECT count(*) AS n FROM sessions').get().n,0);
  assert.equal(db.prepare('SELECT author FROM posts').get().author,id);
  assert.equal(db.prepare("SELECT post FROM post_search WHERE post_search MATCH 'rehearsal'").get().post,post.id);
  assert(original.usage>0&&original.usage<=100);
  assert.equal(db.prepare('SELECT author FROM comments').get().author,friend.id);
  assert.equal(db.prepare('SELECT count(*) n FROM story_reads').get().n,0);
  assert.equal(db.prepare("SELECT story_post FROM messages WHERE content='Private reply'").get().story_post,post.id);
  assert.equal(db.prepare("SELECT recipient FROM messages WHERE content='Durable reply'").get().recipient,id);
  assert.equal(db.prepare('SELECT mode FROM story_contacts WHERE player=? AND peer=?').get(id,friend.id).mode,'star');
  assert.equal(db.prepare('SELECT revision FROM story_options WHERE player=?').get(id).revision,1);
  for(const table of ['private_stories','story_grants','story_reply_links']){
    assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,0);
  }
  assert.equal(db.prepare('SELECT count(*) n FROM friends').get().n,1);
  const login=visitor(protectedEnv(target));
  assert.equal((await login.ask('/session/login',credentials)).next,'second');
  assert.equal((await login.ask('/session/second',{code:codes[0]})).id,id);
  assert.equal((await login.ask('/auth/user')).user.wasdNumber,originalNumber);
  assert.deepEqual((await login.ask('/users/'+id+'/duo-ranks')).ranks,{lol:'gold'});
  await login.ask('/users/'+friend.id+'/duo-ranks',undefined,403);
  await assert.rejects(restoreEmpty(env,target.DB,key,plan),/empty database/);
  await assert.rejects(restoreEmpty(env,env.DB,key,plan),/empty database/);
  assert.equal((await a.ask('/session')).id,id);
});

test('a damaged or misbound archive, unknown application table or missing migration is never accepted',async()=>{
  const {env,store}=await vaultFixture();
  await archive(env,'release','1'.repeat(40));
  const {key}=await latestArchive(env);
  await assert.rejects(restoreEmpty(env,bindings({empty:true}).DB,key,plan.slice(0,-1)),/archive_history/);
  await assert.rejects(restoreEmpty({...env,WASD_ARCHIVE_KEY:'55'.repeat(32)},bindings({empty:true}).DB,key,plan));
  const blob=store.get(key).bytes;
  blob[blob.length-1]^=1;
  await assert.rejects(recheck(env));
  env.DB.db.exec('CREATE TABLE future_feature(id TEXT)');
  await assert.rejects(archive(env,'manual','2'.repeat(40)),/archive_scope/);
  assert.equal(store.size,1);
});

for(const count of [12,16,20,21,23,25,26,30,31,32,33,35])test(`a ${count}-migration database can be cloned and upgraded without changing its original history`,async()=>{
  const {env}=await vaultFixture();
  env.DB=bindings({empty:true}).DB;
  await migrate(env.DB,plan.slice(0,count));
  await checkBinding(env);
  const db=env.DB.db;
  db.exec("INSERT INTO players(id,login_key,password_hash,name,avatar,created,seen) VALUES('a','a','a','玩家','',1,1)");
  db.exec("INSERT INTO posts(id,author,category,game,title,content,images,tags,video,created) VALUES('b','a','team','CS2','双排','一起玩吧','[]','[]','',1)");
  db.exec("INSERT INTO comments(id,post,author,content,created) VALUES('c','b','a','收到',2)");
  db.exec("INSERT INTO seats(player,ticket,game,mode,mic,joined,heartbeat) VALUES('a','ticket','cs2','casual',1,1,1)");
  if(count>=20)db.exec(`
    INSERT INTO players(id,login_key,password_hash,name,avatar,created,seen) VALUES('host','host','fixture','队长','',1,1);
    INSERT INTO sessions(token_hash,player,expires) VALUES('login','host',9999999999999);
    INSERT INTO squads(id,owner,owner_session,game,mode,region,capacity,require_mic,hidden,code,created,expires)
      VALUES('current','host','login','cs2','casual','any',3,0,0,'TEST',1,9999999999999);
    INSERT INTO squad_members(player,room,admission,joined_session,mic,joined,heartbeat)
      VALUES('host','current','fixture','login',1,1,1);`);
  if(count>=30)db.exec("INSERT INTO messages(id,sender,recipient,content,created) VALUES('msg','a','host','before stories',9)");
  await archive(env,'release','2'.repeat(40));
  const {key}=await latestArchive(env);
  const target=bindings({empty:true});
  await restoreEmpty(env,target.DB,key,plan);
  assert.equal(target.DB.db.prepare('SELECT author FROM posts').get().author,'a');
  assert.equal(target.DB.db.prepare('SELECT count(*) AS n FROM d1_migrations').get().n,count);
  assert.equal(await migrate(target.DB,plan),plan.length-count);
  assert.equal(db.prepare('SELECT count(*) AS n FROM d1_migrations').get().n,count);
  assert.equal(target.DB.db.prepare('SELECT count(*) AS n FROM seats').get().n,0);
  // Run the same upgrade in place with a pre-existing queue ticket.
  assert.equal(await migrate(env.DB,plan),plan.length-count);
  assert.equal(db.prepare("SELECT count(*) AS n FROM seats WHERE ticket='ticket' AND style='any' AND language='any' AND tier=0 AND same_rank=0").get().n,1);
  if(count>=20){
    const room=db.prepare("SELECT * FROM squads WHERE id='current'").get();
    assert.equal(room.code,'TEST');
    assert.equal(room.recruit_post,null);
    assert.equal(room.recruit_offer,null);
    assert.equal(room.duo,0);
    assert.equal(room.rules,'{}');
    assert.equal(room.rally_post,null);
    assert.equal(db.prepare("SELECT room FROM squad_members WHERE player='host'").get().room,'current');
    assert.equal(target.DB.db.prepare('SELECT count(*) n FROM squads').get().n,0);
  }
  for (const upgraded of [env.DB,target.DB]){
    assert.equal(await migrate(upgraded,plan),0);
    const check=upgraded.db;
    if(count>=30)assert.equal(check.prepare("SELECT content FROM messages WHERE id='msg' AND story_post IS NULL").get().content,'before stories');
    assert.equal(check.prepare("SELECT name FROM players WHERE id='a' AND allow_follows=1").get().name,'玩家');
    assert.equal(check.prepare("SELECT content FROM posts WHERE id='b' AND edited IS NULL AND studio_key IS NULL AND auto_title=0").get().content,'一起玩吧');
    assert.equal(check.prepare("SELECT content FROM comments WHERE post='b' AND mentioned IS NULL AND reply_to IS NULL").get().content,'收到');
    assert.deepEqual(check.prepare('PRAGMA foreign_key_check').all(),[]);
  }
});

test('slot and recovery checks reject a different pair of keys before exposing any records',async()=>{
  const {env}=await vaultFixture();
  await checkBinding(env,true);
  await checkBinding(env);
  await archive(env,'manual','2'.repeat(40));
  const {key}=await latestArchive(env);
  for(const name of ['WASD_TOTP_KEY','WASD_ARCHIVE_KEY']){
    const wrong={...env,[name]:'af'.repeat(32)};
    await assert.rejects(checkBinding(wrong,true),/guard_binding/);
    const target=bindings({empty:true});
    await assert.rejects(restoreEmpty(wrong,target.DB,key,plan));
    assert.equal(target.DB.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table'").get().n,0);
  }
  await assert.rejects(checkBinding({...env,WASD_TOTP_KEY:env.WASD_ARCHIVE_KEY}),/guard_binding/);
});

test('production D1 internal tables never reach column introspection during a release backup',async()=>{
  const {env}=await vaultFixture();
  const db=env.DB.db;
  db.exec('CREATE TABLE _cf_KV(key TEXT PRIMARY KEY, value BLOB)');
  db.setAuthorizer((op,name,target)=>{
    if(op===constants.SQLITE_PRAGMA&&target?.startsWith('_cf_'))return constants.SQLITE_DENY;
    if(op===constants.SQLITE_READ&&name?.startsWith('_cf_'))return constants.SQLITE_DENY;
    return constants.SQLITE_OK;
  });
  const backup=await archive(env,'release','3'.repeat(40));
  assert.equal(backup.checked,true);
  assert.equal((await recheck(env)).verified,true);
});

test('limited D1 compounds check total capacity across all table groups before reading any records',async()=>{
  const {env,store}=await vaultFixture();
  const db=env.DB.db;
  db.exec(`INSERT INTO players(id,login_key,password_hash,name,avatar,created,seen) VALUES('a','a','a','玩家','',1,1);
    WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM c WHERE i<10000)
    INSERT INTO security_events(id,player,kind,device,created) SELECT CAST(i AS TEXT),'a','browser','Web',i FROM c;
    WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM c WHERE i<10000)
    INSERT INTO posts(id,author,category,game,title,content,images,tags,video,created)
      SELECT CAST(i AS TEXT),'a','team','CS2','一起','玩','[]','[]','',i FROM c;`);
  const prepare=env.DB.prepare.bind(env.DB);
  let groups=0;
  env.DB.prepare=sql=>{
    if(sql.startsWith('SELECT sum(n)')){
      assert.ok(sql.split(' UNION ALL ').length<=5);
      groups++;
    }
    assert.ok(!sql.startsWith('SELECT * FROM '));
    return prepare(sql);
  };
  await assert.rejects(archive(env,'release','4'.repeat(40)),/archive_capacity/);
  assert(groups>1);
  assert.equal(store.size,0);
});

test('community restore keeps authorship, follows, comment replies, likes, progress, and discards transient squads and feedback',async()=>{
  const {env}=await vaultFixture(),a=visitor(env),b=visitor(env);
  const {id}=await a.ask('/session/signup',credentials);
  const friend=await b.ask('/session/signup',{...credentials,email:'friend02',name:'Friend 2'});
  const {requestId}=await a.ask('/friends/add',{friendId:friend.id});
  await b.ask('/friends/requests/'+requestId,{action:'accept'});
  await b.ask('/connections/'+id,{},200,{},'PUT');
  const {post}=await a.ask('/posts',{title:'New post',content:'Testing archives'});
  await a.ask('/posts/'+post.id,{title:'Edited post',content:'Updated archive',tags:[],revision:null},200,{},'PUT');
  const root=(await a.ask('/posts/'+post.id+'/comments',{content:'One'})).comment;
  const child=(await b.ask('/posts/'+post.id+'/comments',{content:'Two',replyTo:root.id,mention:id})).comment;
  await a.ask('/comments/'+child.id+'/like',{},200,{},'PUT');
  const {day}=await a.ask('/growth');
  await a.ask('/growth/claim',{action:'checkin',day});
  await a.ask('/growth/title',{title:'debut'},200,{},'PUT');
  await a.ask('/squads/enter',{action:'create',game:'cs2',mic:false,mode:'casual',capacity:5});
  env.DB.db.prepare('INSERT INTO match_pauses VALUES(?,?,?)').run(id,friend.id,Date.now()+60000);
  const {slots}=await b.ask('/match/activity');
  await b.ask('/match/night',{game:'lol',starts:slots[0]});
  const {publicKey}=await b.ask('/match/push-key',{});
  const {ticketId}=await b.ask('/match/join',{ticketId:crypto.randomUUID(),game:'lol',extraGames:['cs2'],mic:true,mode:'casual'});
  await b.ask('/match/watch',{ticketId,minutes:15,push:{publicKey,endpoint:'https://fcm.googleapis.com/fcm/send/LOCAL_TEST_ADDRESS'}});
  env.DB.db.exec(`INSERT INTO story_push_devices (id,player,session,endpoint_hash,sealed,bucket,locale,zone,added)
      SELECT 'dummy',player,token_hash,'fingerprint','sealed',0,'en','UTC',1 FROM sessions LIMIT 1;
    INSERT INTO story_push_jobs VALUES ('dummy','story',0,1,2);
    INSERT INTO story_push_counts(hour,accepted) VALUES(1,1);`);
  const ephemeral=['story_push_devices','story_push_jobs','story_push_counts'];
  for(const t of ['seats','duo_nights','duo_push_key','duo_samples',...ephemeral]){
    assert.equal(env.DB.db.prepare('SELECT count(*) n FROM '+t).get().n,1);
  }
  const original=await archive(env,'manual','1'.repeat(40));
  assert(original.checked);
  const target=bindings({empty:true});
  await restoreEmpty(env,target.DB,(await latestArchive(env)).key,plan);
  const db=target.DB.db;
  for(const t of ['squads','squad_members','match_pauses','recent_teammates','sessions','seats','duo_nights','duo_push_key','duo_samples',...ephemeral]){
    assert.equal(db.prepare('SELECT count(*) n FROM '+t).get().n,0);
  }
  assert.equal(db.prepare('SELECT author FROM follows WHERE player=?').get(friend.id).author,id);
  assert.equal(db.prepare('SELECT title FROM posts').get().title,'Edited post');
  assert.equal(db.prepare('SELECT reply_to FROM comments WHERE id=?').get(child.id).reply_to,root.id);
  assert.equal(db.prepare('SELECT player FROM comment_likes WHERE comment=?').get(child.id).player,id);
  assert.equal(db.prepare("SELECT comment_id FROM notices WHERE kind='reply'").get().comment_id,child.id);
  assert.equal(db.prepare("SELECT count(*) n FROM post_search WHERE post_search MATCH 'Updated'").get().n,1);
  const progress=db.prepare('SELECT * FROM player_progress WHERE player=?').get(id);
  assert.equal(progress.bonus,10);
  assert.equal(progress.title,'debut');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('game wishes, draft revisions and scheduled seats restore with the right owners and no login or room grant',async()=>{
  const {env}=await vaultFixture(),a=visitor(env),b=visitor(env);
  const {id}=await a.ask('/session/signup',credentials);
  const guest=await b.ask('/session/signup',{...credentials,email:'peer9',name:'Peer'});
  await a.ask('/games/wishes',{title:'深岩银河',support:true});
  const draft={game:'itt',content:'尚未发布',type:'team'};
  const {ref}=await a.ask('/drafts',{draft});
  await a.ask('/drafts',{draft,ref});
  const {post}=await a.ask('/posts',{type:'team',gameName:'双人成行',studioKey:crypto.randomUUID(),
    rally:{starts:Date.now()+3600000,rules:{platform:'pc',chapter:'fresh'},region:'any',
      mode:'casual',capacity:2,requireMic:false,approval:false}});
  await b.ask('/posts/'+post.id+'/rally',{action:'reserve',mic:false,offer:post.rally.offer});
  const saved=await archive(env,'manual','1'.repeat(40));
  assert(saved.checked);
  const target=bindings({empty:true});
  await restoreEmpty(env,target.DB,(await latestArchive(env)).key,plan);
  const db=target.DB.db;
  const row=q=>db.prepare(q).get();
  assert.equal(row('SELECT player FROM game_wishes').player,id);
  assert.equal(row('SELECT player FROM post_drafts WHERE revision=2').player,id);
  assert.equal(JSON.parse(row('SELECT payload FROM post_drafts').payload).content,'尚未发布');
  assert.equal(row('SELECT player FROM rally_seats WHERE approved=1').player,guest.id);
  assert.equal(row('SELECT post FROM rallies WHERE launched=0').post,post.id);
  assert.equal(row('SELECT author FROM posts WHERE studio_digest IS NOT NULL').author,id);
  assert.equal(row('SELECT COUNT(*) AS n FROM sessions').n,0);
  assert.equal(row('SELECT COUNT(*) AS n FROM squad_members').n,0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('forum restore keeps private ballots, voting deadlines, pins, clips, replies and searchable choices',async()=>{
  const {env}=await vaultFixture();
  const {visitor:player}=await import('./visitor.mjs');
  const a=await player(env).signup('Archive owner'),b=await player(env).signup('Archive voter');
  const clip='/media/'+crypto.randomUUID()+'.mp4',image='/media/'+crypto.randomUUID()+'.jpg';
  env.DB.db.prepare('INSERT INTO uploads(path,player,created,clip_bytes) VALUES(?,?,1,2048),(?,?,1,0)').run(clip,a.id,image,b.id);
  const poll={hours:72,question:'周末开荒投票',options:['轻松种田','加入探险团'],multiple:false};
  const {post}=await a.ask('/posts',{poll,videoUrl:clip});
  const endpoint='/posts/'+post.id;
  await a.ask(endpoint+'/profile-pin',{},200,'PUT');
  await b.ask(endpoint+'/poll',{choices:[1]},200,'PUT');
  const {comment}=await b.ask(endpoint+'/comments',{image,content:'赞同'});
  await a.ask('/comments/'+comment.id+'/pin',{},200,'PUT');
  await archive(env,'manual','1'.repeat(40));
  const target=bindings({empty:true});
  await restoreEmpty(env,target.DB,(await latestArchive(env)).key,plan);
  const db=target.DB.db;
  const restored=player(target),detail=(await restored.ask(endpoint)).post;
  assert.equal(detail.videoUrl,clip);assert.equal(detail.poll.ends,post.poll.ends);assert(detail.profilePinned);
  assert.equal((await restored.ask('/posts?query='+encodeURIComponent(poll.options[1]))).posts[0].id,post.id);
  const ballot=(await restored.ask(endpoint+'/poll')).poll;
  assert.deepEqual(ballot.counts,[0,1]);assert.deepEqual(ballot.mine,[]);
  assert.equal(db.prepare('SELECT player FROM poll_votes').get().player,b.id);
  const [item]=(await restored.ask(endpoint+'/comments')).comments;
  assert.equal(item.image,image);assert(item.pinned);
  assert.equal(db.prepare('SELECT player FROM uploads WHERE in_comments=1').get().player,b.id);
  assert.equal(db.prepare('SELECT player FROM uploads WHERE clip_bytes=2048').get().player,a.id);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('feed opt-outs and deliberate choices survive recovery while reading signals and hidden post IDs stay out of backups',async()=>{
  const {env}=await vaultFixture(),a=visitor(env),b=visitor(env);
  const {id}=await a.ask('/session/signup',credentials);
  const friend=await b.ask('/session/signup',{...credentials,email:'feedfriend',name:'Friend'});
  const {post}=await b.ask('/posts',{content:'小队',gameName:'CS2'});
  await a.ask('/forum/interests',{owner:id,revision:0,enabled:false,choices:{genshin:-1}},200,{},'PUT');
  await a.ask('/forum/hidden',{owner:id,revision:1,post:post.id,hide:true},200,{},'PUT');
  await b.ask('/forum/signals',{owner:friend.id,revision:0,game:'cs2',kind:'read'});
  const count=(db,t)=>db.prepare('SELECT count(*) AS n FROM '+t).get().n;
  for(const t of ['feed_signals','feed_hidden'])assert.equal(count(env.DB.db,t),1);
  await archive(env,'manual','1'.repeat(40));
  const {key}=await latestArchive(env),target=bindings({empty:true});
  await restoreEmpty(env,target.DB,key,plan);
  const stored=target.DB.db.prepare('SELECT * FROM feed_settings WHERE player=?').get(id);
  assert.equal(stored.enabled,0);
  assert.deepEqual(JSON.parse(stored.choices),{genshin:-1});
  for(const t of ['feed_signals','feed_hidden'])assert.equal(count(target.DB.db,t),0);
});
