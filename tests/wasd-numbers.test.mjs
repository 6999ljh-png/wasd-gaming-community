import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bindings} from './site-db.mjs';
import {visitor,uuid} from './visitor.mjs';
import {migrations,planOf} from '../deploy/migrations.mjs';
import {migrate} from '../worker/managed-db.mjs';
import {activate} from '../worker/publication.mjs';

const number=/^[1-9][0-9]{7}$/;
const spaced=n=>n.slice(0,4)+' '+n.slice(4);
const owner=async client=>(await client.ask('/auth/user')).user;

test('a permanent public number works in profiles, search and friend requests, respecting blocks',async()=>{
  const env=bindings(),guest=visitor(env);
  const a=await visitor(env).signup('冬青'),b=await visitor(env).signup('夏日橘子汽水');
  assert.equal(env.DB.db.prepare('SELECT count(*) n FROM wasd_numbers WHERE player IS NOT NULL').get().n,2);
  const me=await owner(a),peer=await owner(b);
  const n=peer.wasdNumber;
  assert.match(n,number);
  assert.match(me.wasdNumber,number);
  assert.notEqual(n,me.wasdNumber);
  assert.equal((await guest.ask('/players/'+b.id)).player.wasdNumber,n);
  assert.equal((await guest.ask('/players/'+n)).player.id,b.id);
  assert.equal((await guest.ask('/leaderboard')).leaderboard.find(p=>p.id===b.id).wasdNumber,n);
  const query='?q='+encodeURIComponent(spaced(n));
  assert.deepEqual((await a.ask('/players'+query)).players.map(p=>p.id),[b.id]);
  assert.equal((await a.ask('/players?q='+encodeURIComponent('橘子'))).players[0].wasdNumber,n);
  assert.equal((await a.ask('/connections'+query)).people[0].wasdNumber,n);
  const fullWidth=spaced(n).replace(/\d/g,d=>String.fromCharCode(0xff10+Number(d)));
  assert.equal((await a.ask('/players?q='+encodeURIComponent(fullWidth))).players[0].id,b.id);
  const bad=['00000000',n.slice(0,-1),n+'0','+'+n,Number(n)];
  for(const friendId of bad)await a.ask('/friends/add',{friendId},400);
  await a.ask('/friends/add',{friendId:me.wasdNumber},400);
  const absent=['12345678','12345679','12345680'].find(x=>![n,me.wasdNumber].includes(x));
  await a.ask('/friends/add',{friendId:absent},404);
  const {requestId}=await a.ask('/friends/add',{friendId:' '+spaced(n)+' '});
  await b.ask('/friends/requests/'+requestId,{action:'accept'});
  assert.equal((await a.ask('/friends')).friends[0].wasdNumber,n);
  const changed=await b.ask('/users/'+b.id+'/profile',{...peer,name:'冬青',wasdNumber:me.wasdNumber},200,'PUT');
  assert.equal(changed.user.wasdNumber,n);
  assert.equal((await a.ask('/players?q='+encodeURIComponent('冬青'))).players.length,2);
  await b.ask('/blocks',{peer:a.id});
  assert.equal((await b.ask('/friends')).blocked[0].wasdNumber,me.wasdNumber);
  await a.ask('/players/'+n,undefined,404);
  assert.deepEqual((await a.ask('/players'+query)).players,[]);
  assert.deepEqual((await a.ask('/connections'+query)).people,[]);
  await a.ask('/friends/add',{friendId:n},409);
});

function insert(db,id,i){
  db.prepare("INSERT INTO players(id,login_key,password_hash,name,avatar,created,seen) VALUES (?,?,'hash','同名','wasd:0',?,0)").run(id,'user'+i,i);
}

test('upgrade covers inactive accounts, guards publication and never renumbers a player on retry',async()=>{
  const {DB}=bindings({empty:true}),db=DB.db,plan=planOf(await migrations());
  const prev=plan.findIndex(m=>m.name.startsWith('0035_wasd_numbers_'));
  assert.equal(prev,35);
  await migrate(DB,plan.slice(0,prev));
  const a=uuid(),b=uuid();
  insert(db,a,0);insert(db,b,1);
  db.prepare('INSERT INTO friends(a,b,created) VALUES (min(?1,?2),max(?1,?2),1)').run({'1':a,'2':b});
  for(let i=2;i<2100;i++)insert(db,uuid(),i);
  await migrate(DB,plan);
  const publish=()=>activate(DB,null,{run:1},'https://wasd.example.test');
  assert.equal(await publish(),false);
  const {backfillNumbers}=await import('../worker/wasd-numbers.mjs');
  await backfillNumbers(DB);
  const all=()=>db.prepare('SELECT player,number FROM wasd_numbers ORDER BY player').all();
  const saved=all();
  assert.equal(saved.length,2100);
  assert.equal(new Set(saved.map(p=>p.number)).size,2100);
  assert(saved.every(p=>number.test(p.number)));
  await backfillNumbers(DB);
  assert.deepEqual(all(),saved);
  assert.equal(await publish(),true);
  assert.equal(db.prepare('SELECT count(*) n FROM friends').get().n,1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  const n=saved.find(r=>r.player===a).number;
  const anon=visitor({DB});
  assert.equal((await anon.ask('/players?q='+n)).players[0].id,a);
  assert.equal((await anon.ask('/players/'+n)).player.id,a);
});

test('a collision skips assigned and retired numbers, invalid numbers and double assignments are rejected',async()=>{
  const {claimNumber}=await import('../worker/wasd-numbers.mjs');
  const {DB}=bindings(),db=DB.db,a=uuid(),b=uuid(),c=uuid();
  insert(db,a,0);insert(db,b,1);insert(db,c,2);
  for(const bad of ['01234567','1234567','123456789','1234abcd','1234 5678']){
    assert.throws(()=>db.prepare('INSERT INTO wasd_numbers(player,number) VALUES (?,?)').run(a,bad),/CHECK/);
  }
  await claimNumber(DB,a,['12345678']).run();
  await claimNumber(DB,b,['12345678','23456789']).run();
  await claimNumber(DB,b,['34567890']).run();
  assert.equal(db.prepare('SELECT number FROM wasd_numbers WHERE player=?').get(b).number,'23456789');
  assert.throws(()=>db.prepare("INSERT INTO wasd_numbers(player,number) VALUES (?,'34567890')").run(b),/UNIQUE/);
  db.prepare('DELETE FROM players WHERE id=?').run(a);
  await claimNumber(DB,c,['12345678','23456789','34567890']).run();
  assert.equal(db.prepare("SELECT player FROM wasd_numbers WHERE number='12345678'").get().player,null);
  assert.equal(db.prepare('SELECT number FROM wasd_numbers WHERE player=?').get(c).number,'34567890');
  await visitor({DB}).ask('/players/12345678',undefined,404);
});
