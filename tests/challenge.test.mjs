import assert from 'node:assert/strict';
import {test} from 'node:test';
import {bindings} from './site-db.mjs';
import {visitor,uuid} from './visitor.mjs';
import {widget} from '../worker/challenge.mjs';
import {site} from '../worker/release-format.mjs';

function fake(t,env) {
  const spent=new Set(),secret=uuid();
  env.WASD_TURNSTILE='1';
  env.TURNSTILE_SECRET=secret;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,'https://challenges.cloudflare.com/turnstile/v0/siteverify');
    assert.equal(options.method,'POST');
    assert.equal(options.redirect,'manual');
    assert.equal(options.body.get('secret'),secret);
    const token=options.body.get('response');
    if(token==='offline')throw Error('Offline');
    if(token==='redirect')return new Response(null,{status:302});
    if(token==='error')return new Response(null,{status:502});
    if(spent.has(token))return Response.json({success:false});
    spent.add(token);
    return Response.json({success:token!=='invalid',action:token.split('-')[0],
      hostname:token==='signup-other'?'elsewhere.test':new URL(site).hostname});
  });
}
test('registration requires a successful, fresh challenge bound to the right site and action; errors fail closed',async t=>{
  const env=bindings(),a=visitor(env),input={name:'Tester',email:'turnstile',password:uuid()};
  env.WASD_TURNSTILE='1';
  await a.ask('/session/signup',input,503);
  fake(t,env);
  assert.deepEqual(await a.ask('/auth/challenge'),{sitekey:widget});
  for(const token of ['', 'x'.repeat(2049),'invalid','signup-other','login-id','offline','error','redirect']){
    await a.ask('/session/signup',{...input,turnstile:token},['offline','error','redirect'].includes(token)?503:428);
  }
  assert.equal((await a.ask('/session')).id,null);
  const turnstile='signup-success';
  await a.ask('/session/signup',{...input,turnstile});
  await visitor(env).ask('/session/signup',{...input,email:'new_user',turnstile},428);
});
test('ordinary login is unchanged; repeated logins and frequent posts step up before writing',async t=>{
  const env=bindings(),a=await visitor(env).signup('玩家');
  fake(t,env);
  await a.ask('/session/logout',{});
  await a.ask('/session/login',a.login);
  await a.ask('/session/logout',{});
  await a.ask('/session/login',{...a.login,password:uuid()},401);
  await a.ask('/session/login',a.login,428);
  await a.ask('/session/login',{...a.login,turnstile:'login-ok'});
  const input={title:'队友',content:'开黑'};
  await a.ask('/posts',input);await a.ask('/posts',input);
  await a.ask('/posts',input,428);
  assert.equal((await a.ask('/posts')).posts.length,2);
  await a.ask('/posts',{...input,turnstile:'post-ok'});
});
