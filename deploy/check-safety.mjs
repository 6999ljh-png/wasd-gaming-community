import assert from 'node:assert/strict';
import {site} from '../worker/release-format.mjs';
import {widget} from '../worker/challenge.mjs';
import {hash} from '../worker/db.mjs';

// Exercise a real upgrade through the public router and private service binding.
async function listen(ask,headers,open) {
  const result=await ask('/api/1/live',{headers:{...headers,Upgrade:'websocket'}});
  assert.equal(result.status,101,'websocket upgrade');
  const socket=result.webSocket;
  open.push(socket);
  const events=[];
  let wake;
  const emit=event=>{events.push(event);wake?.();};
  socket.addEventListener('message',ev=>emit(ev.data));
  socket.addEventListener('close',ev=>emit('closed:'+ev.code));
  socket.accept();
  const expect=async label=>{
    if(!events.length)await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Missing notification '+label)),4000);
      wake=()=>{clearTimeout(timer);wake=null;resolve();};
    });
    assert.equal(events.shift(),label);
  };
  await expect('ready:b');
  socket.send('ping');
  await expect('pong');
  return expect;
}

// Isolated Miniflare bindings. Neither a public site nor a real widget is contacted.
export function localSafety() {
  const secret=crypto.randomUUID(),pending=new Set();
  const proof=()=>{
    const token=crypto.randomUUID();
    pending.add(token);
    return token;
  };
  async function provider(request) {
    const input=new URLSearchParams(await request.text());
    const success=input.get('secret')===secret&&pending.delete(input.get('response'));
    return Response.json({success,hostname:new URL(site).hostname,action:'signup'});
  }
  async function verify(ask,headers,uid,password,db) {
    const config=await ask('/api/1/auth/challenge');
    assert.deepEqual(await config.json(),{sitekey:widget});
    const peer={Origin:site,'Content-Type':'application/json'};
    const request=async(h,path,input,expected=200)=>{
      const res=await ask('/api/1'+path,{headers:h,method:input?'POST':'GET',body:input?JSON.stringify(input):undefined});
      assert.equal(res.status,expected,path);
      return res.json();
    };
    const player=await ask('/api/1/session/signup',{method:'POST',headers:peer,
      body:JSON.stringify({email:'peer',name:'队友',password:crypto.randomUUID(),turnstile:proof()})});
    assert.equal(player.status,200);
    peer.cookie=player.headers.get('set-cookie').split(';')[0];
    const {id}=await player.json();
    const open=[];
    const upgrade={Upgrade:'websocket'};
    assert.equal((await ask('/api/1/live',{headers:{...upgrade,Origin:site}})).status,401);
    assert.equal((await ask('/api/1/live',{headers:{...upgrade,...headers,Origin:'https://invalid.example'}})).status,403);
    assert.equal((await ask('/api/1/live',{headers})).status,426);
    try {
      const mine=await listen(ask,headers,open);
      const invite=await request(peer,'/friends/add',{friendId:uid});
      await mine('friends');
      const list=await request(headers,'/friends');
      assert.equal(list.friends.length,0);
      assert.equal(list.requests[0].id,invite.requestId);
      await request(headers,'/friends/requests/'+invite.requestId,{action:'accept'});
      await mine('friends');
      await request(peer,'/messages/send',{id:crypto.randomUUID(),recipientId:uid,content:'只从 API 获取正文'});
      await mine('message');
      await request(headers,'/messages/'+id);
      await mine('inbox');
      const join={game:'lol',mode:'casual',region:'asia',skill:3,mic:true};
      const ticketId=crypto.randomUUID();
      await request(headers,'/match/join',{...join,ticketId:crypto.randomUUID()});
      await mine('party');
      const {matchId}=await request(peer,'/match/join',{...join,ticketId});
      await mine('match');
      await request(peer,'/match/ready',{ticketId,matchId});
      await mine('match');
      await request(peer,'/match/message',{ticketId,matchId,id:crypto.randomUUID(),text:'临时房间'});
      await mine('match');
      await request(peer,'/match/leave',{ticketId,matchId});
      await mine('match');
      // The board and the ordinary queue must compete for the same two
      // seats on real D1. Only the owner gets the search ticket.
      const search=await request(headers,'/match/join',{...join,listed:true,ticketId:crypto.randomUUID()});
      await mine('party');
      assert.equal(search.listed,true);
      const {listings}=await request(peer,'/match/board?game=lol');
      assert.equal(listings.length,1);
      const listingId=listings[0].id;
      assert.notEqual(listingId,search.ticketId);
      assert.deepEqual(listings,[{id:listingId,...join,sameMic:false}]);
      const guest=await request(peer,'/match/board/join',{...join,listingId});
      await mine('match');
      assert.equal((await request(headers,'/match/status?ticketId='+search.ticketId)).opponent.id,id);
      assert.deepEqual((await request(peer,'/match/board')).listings,[]);
      await request(peer,'/match/leave',guest);
      await mine('match');
      const card=await request(peer,'/match/invite',{...join,peer:uid});
      await mine('party');
      const inbox=await request(headers,'/updates');
      assert.equal(inbox.party.invitations[0].id,card.id);
      assert.equal(inbox.party.current,null);
      const privateRoom=await request(headers,'/match/invite/'+card.id,{action:'accept',mic:false});
      await mine('party');
      const host=await request(peer,'/updates');
      assert.equal(host.party.current.privateRoom,true);
      assert.notEqual(host.party.current.ticketId,privateRoom.ticketId);
      const lobby=await request(headers,'/match/status?ticketId='+privateRoom.ticketId);
      assert.equal(lobby.opponent.id,id);
      assert.equal(lobby.privateRoom,true);
      const ready={matchId:lobby.matchId,remember:true,gameTag:'local-only'};
      await request(peer,'/match/ready',{...ready,ticketId:host.party.current.ticketId});
      await mine('match');
      assert.deepEqual((await request(headers,'/match/recent')).teammates,[]);
      await request(headers,'/match/ready',{...ready,ticketId:privateRoom.ticketId});
      await mine('friends');
      await request(headers,'/match/leave',{ticketId:privateRoom.ticketId});
      await mine('match');
      const history=await request(headers,'/match/recent');
      assert.equal(history.teammates.length,1);
      assert.equal(history.teammates[0].peer,id);
      assert.equal(history.teammates[0].region,'asia');
      assert.equal(JSON.stringify(history).includes(ready.gameTag),false);
      const now=await request(peer,'/friends');
      assert.equal(now.friends[0].id,uid);
      assert.equal(now.requests.length,0);
      await request(peer,'/admin/queue',null,403);
      // The local account test just unlinked its mailbox. Bind an isolated owner
      // fixture to test unlocking, content removal, suspension and audit history.
      const subject=await hash('wasd-identity:email:staff@example.test');
      await db.batch([
        db.prepare('INSERT INTO moderation_owners(subject) VALUES(?)').bind(subject),
        db.prepare("INSERT INTO account_links(id,player,provider,subject,label,linked) VALUES(?,?,'email',?,?,?)")
          .bind(crypto.randomUUID(),uid,subject,'s•••@example.test',Date.now()),
      ]);
      const {post}=await request(peer,'/posts',{title:'临时内容',content:'用后移除'});
      const theirs=await listen(ask,peer,open);
      await request(headers,'/posts/'+post.id+'/comments',{content:'只有通知类型经实时连接传递'});
      await theirs('community');
      await request(headers,'/posts/'+post.id+'/like',{});
      await theirs('community');
      const report=await request(headers,'/reports',{kind:'post',target:post.id,reason:'spam'});
      await request(headers,'/admin/queue',null,403);
      await request(headers,'/admin/session',{password});
      const pulse=await request(headers,'/admin/pulse');
      assert(pulse.images&&pulse.database&&pulse.factor&&pulse.vault);
      const stats=await request(headers,'/admin/overview');
      assert(stats.backup.size>0&&stats.stats.total>=2);
      assert.equal((await request(headers,'/admin/rehearse',{})).verified,true);
      assert.equal((await request(headers,'/admin/backup',{})).source,'manual');
      const queue=await request(headers,'/admin/queue');
      assert.equal(queue.open[0].id,report.id);
      await request(headers,'/admin/decision',{action:'ban',reportId:report.id,remove:true,reason:'测试',hours:1});
      await theirs('closed:4001');
      assert.equal((await request(peer,'/session')).id,null);
      assert.equal((await request(headers,'/posts')).posts.length,0);
      assert.deepEqual((await request(headers,'/match/recent')).teammates,[]);
      await request(headers,'/admin/decision',{action:'unban',subject:id,reason:'测试结束'});
      const audit=await request(headers,'/admin/queue');
      assert.equal(audit.count,0);
      assert.equal(audit.history.length,2);
      await request(headers,'/blocks',{peer:id});
      assert.equal((await request(headers,'/friends')).friends.length,0);
    } finally {for(const ws of open) if(ws.readyState===1)ws.close(1000,'Done');}
  }
  return {bindings:{WASD_TURNSTILE:'1',TURNSTILE_SECRET:secret},provider,proof,verify};
}
