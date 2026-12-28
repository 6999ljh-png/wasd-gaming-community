import assert from 'node:assert/strict';
import {site} from '../worker/release-format.mjs';
import {widget} from '../worker/challenge.mjs';
import {hash} from '../worker/db.mjs';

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
    const invite=await request(peer,'/friends/add',{friendId:uid});
    const list=await request(headers,'/friends');
    assert.equal(list.friends.length,0);
    assert.equal(list.requests[0].id,invite.requestId);
    await request(headers,'/friends/requests/'+invite.requestId,{action:'accept'});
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
    const report=await request(headers,'/reports',{kind:'post',target:post.id,reason:'spam'});
    await request(headers,'/admin/queue',null,403);
    await request(headers,'/admin/session',{password});
    const open=await request(headers,'/admin/queue');
    assert.equal(open.open[0].id,report.id);
    await request(headers,'/admin/decision',{action:'ban',reportId:report.id,remove:true,reason:'测试',hours:1});
    assert.equal((await request(peer,'/session')).id,null);
    assert.equal((await request(headers,'/posts')).posts.length,0);
    await request(headers,'/admin/decision',{action:'unban',subject:id,reason:'测试结束'});
    const audit=await request(headers,'/admin/queue');
    assert.equal(audit.count,0);
    assert.equal(audit.history.length,2);
    await request(headers,'/blocks',{peer:id});
    assert.equal((await request(headers,'/friends')).friends.length,0);
  }
  return {bindings:{WASD_TURNSTILE:'1',TURNSTILE_SECRET:secret},provider,proof,verify};
}
