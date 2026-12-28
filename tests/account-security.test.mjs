import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { bindings } from './site-db.mjs';
import app from '../worker/app.mjs';
import { site } from '../worker/release-format.mjs';
import { migrations, planOf } from '../deploy/migrations.mjs';
import { migrate } from '../worker/managed-db.mjs';

const credentials={email:'security_player',name:'Play',password:'some good password'};
const visitor=(env, device='Mozilla/5.0 (iPhone) Version/17 Mobile Safari/604')=>{
  const cookies=new Map();
  const ask=async(path,data,status=200,headers={},method=data?'POST':'GET')=>{
    const response=await app.fetch(new Request(site+'/api/1'+path,{
      headers:{'User-Agent':device,'Content-Type':'application/json',origin:site,
        cookie:[...cookies].map(([k,v])=>k+'='+v).join('; '),...headers},
      method,body:data?JSON.stringify(data):undefined
    }),env);
    for(const c of response.headers.getSetCookie()){
      const [key,value]=c.split(';')[0].split('=');
      if(value) cookies.set(key,value);
      else cookies.delete(key);
      for (const attr of ['Secure','HttpOnly','SameSite=Lax','Path=/']) assert(c.includes(attr));
    }
    assert.equal(response.status,status,path.split('?')[0]);
    if(status===303) {
      assert.equal(response.headers.get('Referrer-Policy'),'no-referrer');
      return response.headers.get('Location');
    }
    return response.json();
  };
  return {cookies,ask};
};

test('security center lists only my devices, preserves the current one, and revokes one or all others',async()=>{
  const env=bindings(),a=visitor(env),b=visitor(env,'Mozilla/5.0 (Windows NT 10.0) Chrome/125.0'),c=visitor(env),d=visitor(env);
  await a.ask('/security',null,401);
  const {id}=await a.ask('/session/signup',credentials);
  await b.ask('/session/login',{...credentials,remember:false});
  await c.ask('/session/login',credentials);
  await d.ask('/session/signup',{...credentials,email:'other'});
  const info=await a.ask('/security');
  assert.equal(info.sessions.length,3);
  assert.deepEqual(info.links,[]);
  const me=info.sessions.find(s=>s.current),pc=info.sessions.find(s=>s.device.includes('Windows'));
  assert(me.device.includes('iPhone'));
  assert(pc.device.includes('Chrome'));
  assert(pc.expires<Date.now()+2*86400000);
  assert(!JSON.stringify(info).includes(a.cookies.get('__Host-wasd')));
  assert(!JSON.stringify(info).includes(env.DB.db.prepare('SELECT token_hash FROM sessions LIMIT 1').get().token_hash));
  await d.ask('/security/revoke',{id:pc.id},404);
  await a.ask('/security/revoke',{id:me.id},400);
  await a.ask('/security/revoke',{id:pc.id});
  assert.equal((await b.ask('/session')).id,null);
  assert.equal((await c.ask('/session')).id,id);
  await a.ask('/security/revoke',{id:'others'});
  assert.equal((await c.ask('/session')).id,null);
  assert.equal((await a.ask('/session')).id,id);
  assert.equal((await d.ask('/security')).sessions.length,1);
});

test('password change requires the old password and rotates all sessions including the current cookie',async()=>{
  const env=bindings(),a=visitor(env),b=visitor(env),stale=visitor(env);
  const {id}=await a.ask('/session/signup',credentials);
  await b.ask('/session/login',credentials);
  stale.cookies.set('__Host-wasd',a.cookies.get('__Host-wasd'));
  const change={currentPassword:credentials.password,password:'Different login!1'};
  await a.ask('/security/password',{...change,currentPassword:'wrong password'},403);
  await a.ask('/security/password',{...change,password:'small'},400);
  await a.ask('/security/password',{...change,password:credentials.password},400);
  assert.equal((await b.ask('/session')).id,id);
  await a.ask('/security/password',change);
  assert.equal((await a.ask('/session')).id,id);
  for (const lost of [b,stale]) assert.equal((await lost.ask('/session')).id,null);
  await b.ask('/session/login',credentials,401);
  assert.equal((await b.ask('/session/login',{...credentials,password:change.password})).id,id);
});

test('additive migration preserves a legacy login and its session',async()=>{
  const env=bindings({empty:true}),plan=planOf(await migrations());
  await migrate(env.DB,plan.slice(0,4));
  const db=env.DB.db,raw='1'.repeat(64),id=crypto.randomUUID(),now=Date.now();
  db.prepare('INSERT INTO players(id,login_key,password_hash,name,avatar,created,seen) VALUES (?,?,?,?,?,?,?)')
    .run(id,'legacy','old','旧账号','wasd:1',now,now);
  db.prepare('INSERT INTO sessions(token_hash,player,expires) VALUES (?,?,?)')
    .run(createHash('sha256').update(raw).digest('hex'),id,now+86400000);
  await migrate(env.DB,plan);
  const a=visitor(env);
  a.cookies.set('__Host-wasd',raw);
  assert.equal((await a.ask('/session')).id,id);
  assert.equal((await a.ask('/security')).sessions[0].current,true);
  assert.equal(db.prepare('SELECT password_hash FROM players').get().password_hash,'old');
});

const steam='https://steamcommunity.com/openid/login';
const keys=await generateKeyPair('RS256');
const publicKey={...await exportJWK(keys.publicKey),kid:'isolated'};
const cross={'sec-fetch-site':'cross-site',origin:'null'};
function provider(t) {
  const login={subject:'owner@example.test',steamId:'76561198000001234',valid:true,claims:{},exchanges:0};
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    // Worker compatibility date requires manual redirects, reject all 3xx.
    assert.equal(options.redirect,'manual');
    if(String(url)===steam){
      const params=new URLSearchParams(options.body);
      assert.equal(params.get('openid.mode'),'check_authentication');
      assert(!params.has('state'));
      assert.equal(options.method,'POST');
      login.exchanges++;
      return new Response('ns:http://specs.openid.net/auth/2.0\nis_valid:'+login.valid+'\n');
    }
    if(String(url)===login.issuer+'/jwks')return Response.json({keys:[publicKey]});
    assert.equal(String(url),login.issuer+'/token');
    assert.equal(options.method,'POST');
    const data=new URLSearchParams(options.body);
    assert.equal(data.get('redirect_uri'),site+'/api/1/auth/email/callback');
    assert.equal(data.get('grant_type'),'authorization_code');
    assert.equal(data.get('client_id'),login.params.get('client_id'));
    assert.equal(data.get('code'),'one-use');
    assert.equal(createHash('sha256').update(data.get('code_verifier')).digest('base64url'),login.params.get('code_challenge'));
    const time=Math.floor(Date.now()/1000);
    const token=await new SignJWT({email:login.subject,sub:'verified-id',iss:login.issuer,aud:login.params.get('client_id'),
      nonce:login.params.get('nonce'),iat:time,exp:time+300,...login.claims})
      .setProtectedHeader({alg:'RS256',kid:'isolated'}).sign(keys.privateKey);
    login.exchanges++;
    return Response.json({id_token:token,access_token:'not used'});
  });
  login.start=async(browser,method='email',purpose='login')=>{
    const {url}=await browser.ask('/auth/start',{provider:method,purpose,remember:false});
    const target=new URL(url),q=target.searchParams;
    assert(!url.includes(login.subject));
    if(method==='email'){
      assert(target.hostname.endsWith('.cloudflareaccess.com'));
      assert.equal(q.get('code_challenge_method'),'S256');
      assert.equal(q.get('response_type'),'code');
      assert.equal(q.get('prompt'),'login');
      assert(q.get('nonce') && q.get('state'));
      login.issuer=target.origin+target.pathname.replace(/\/authorization$/,'');
      login.params=q;
      return '/auth/email/callback?code=one-use&state='+q.get('state');
    }
    assert.equal(target.origin+target.pathname,steam);
    assert.equal(q.get('openid.mode'),'checkid_setup');
    assert.equal(q.get('openid.realm'),site+'/');
    const back=q.get('openid.return_to'),result=new URL(back);
    const identity='https://steamcommunity.com/openid/id/'+login.steamId;
    const signed={op_endpoint:steam,identity,claimed_id:identity,return_to:back,
      response_nonce:new Date().toISOString().slice(0,19)+'Z'+crypto.randomUUID(),assoc_handle:'isolated'};
    for(const [k,v] of Object.entries({ns:q.get('openid.ns'),mode:'id_res',...signed,
      signed:Object.keys(signed).join(','),sig:'offline'})) result.searchParams.set('openid.'+k,v);
    return result.href.replace(site+'/api/1','');
  };
  login.complete=async(browser,method,purpose)=>browser.ask(await login.start(browser,method,purpose),null,303,cross);
  return login;
}
const password=credentials.password;

test('email-looking usernames are never treated as verified, linking requires the password and protects the identity',async t=>{
  const s=provider(t),env=bindings(),a=visitor(env),b=visitor(env);
  const {id}=await a.ask('/session/signup',{...credentials,email:s.subject});
  assert.equal(await s.complete(b,'email','reset'),'/?auth=unbound');
  assert.equal(await s.complete(b,'email','login'),'/?auth=finish');
  assert.equal((await b.ask('/session')).id,null);
  assert.equal(await s.complete(a,'email','link'),'/?auth=link#/security');
  const pending=await a.ask('/auth/pending');
  assert.equal(pending.purpose,'link');
  assert.equal(pending.provider,'email');
  assert(!pending.label.includes(s.subject));
  await a.ask('/security/link',{password:'some wrong password'},403);
  await a.ask('/security/link',{password});
  assert.equal((await a.ask('/security')).links.length,1);
  await a.ask('/security/link',{password},410);
  assert(!JSON.stringify(env.DB.db.prepare('SELECT * FROM account_links').all()).includes(s.subject));
  await b.ask('/session/finish',{...credentials,email:'player2',create:true},409);
  assert.equal(env.DB.db.prepare('SELECT count(*) n FROM players').get().n,1);
  s.subject=s.subject.toUpperCase();
  assert.equal(await s.complete(b,'email','login'),'/?auth=done');
  assert.equal((await b.ask('/session')).id,id);
});

test('Steam signup and independent recovery are single-use and invalidate all pending resets and signed-in devices',async t=>{
  const s=provider(t),env=bindings(),a=visitor(env),b=visitor(env),c=visitor(env),d=visitor(env);
  assert.equal(await s.complete(a,'steam','login'),'/?auth=finish');
  const {id}=await a.ask('/session/finish',{...credentials,create:true});
  assert.equal(await s.complete(b,'steam','login'),'/?auth=done');
  assert.equal((await b.ask('/session')).id,id);
  for (const agent of [c,d]) {
    assert.equal(await s.complete(agent,'steam','reset'),'/?auth=reset');
    assert.equal((await agent.ask('/session')).id,null);
    assert.equal((await agent.ask('/auth/pending')).provider,'steam');
  }
  const reset={password:'My new credential'};
  const old=new Map(c.cookies);
  await c.ask('/session/reset',{password:'weak'},400);
  assert.equal((await c.ask('/session/reset',reset)).id,id);
  for(const agent of [a,b]) assert.equal((await agent.ask('/session')).id,null);
  await d.ask('/session/reset',reset,410);
  for(const [k,v] of old) a.cookies.set(k,v);
  await a.ask('/session/reset',reset,410);
  await b.ask('/session/login',credentials,401);
  assert.equal((await b.ask('/session/login',{...credentials,...reset})).id,id);
  assert.equal(await s.complete(a,'steam','reset'),'/?auth=reset');
  await c.ask('/security/unlink',{provider:'steam',password},403);
  await c.ask('/security/unlink',{provider:'steam',...reset});
  await a.ask('/session/reset',{password},410);
  assert.equal((await c.ask('/security')).links.length,0);
  assert.equal((await b.ask('/session')).id,null);
});

test('verified email supports attaching an existing password account and the reset form',async t=>{
  const s=provider(t),env=bindings(),a=visitor(env),b=visitor(env),c=visitor(env);
  const {id}=await a.ask('/session/signup',credentials);
  assert.equal(await s.complete(b,'email','login'),'/?auth=finish');
  await b.ask('/session/finish',{...credentials,create:false,password:'wrong one'},401);
  assert.equal((await b.ask('/session/finish',{...credentials,create:false})).id,id);
  assert.equal(await s.complete(c,'email','reset'),'/?auth=reset');
  assert.equal((await c.ask('/session/reset',{password:'a different password'})).id,id);
  assert.equal((await a.ask('/session')).id,null);
  assert.equal((await b.ask('/session')).id,null);
  await c.ask('/account',{password:'a different password',confirm:id},200,{},'DELETE');
  assert.equal(env.DB.db.prepare('SELECT count(*) n FROM account_links').get().n,0);
});

test('provider returns require the initiating browser and one-time state, login never accepts unverified assertions',async t=>{
  const s=provider(t),env=bindings(),a=visitor(env),b=visitor(env);
  await a.ask('/auth/start',{provider:'other',purpose:'login'},400);
  await a.ask('/auth/start',{provider:'email',purpose:'link'},401);
  await a.ask('/auth/start',{provider:'email',purpose:'login'},403,cross);
  await a.ask('/session',null,403,cross);
  const path=await s.start(a);
  assert.equal(await b.ask(path,null,303,cross),'/?auth=expired');
  assert.equal(await a.ask(path,null,303,cross),'/?auth=finish');
  assert.equal(await a.ask(path,null,303,cross),'/?auth=expired');
  assert.equal(s.exchanges,1);
  for(const claims of [{nonce:'wrong'},{email_verified:false},{iss:'https://wrong.example.test'},{aud:'wrong'},{exp:10}]){
    s.claims=claims;
    assert.equal(await s.complete(b,'email','login'),'/?auth=failed');
    assert.equal((await b.ask('/session')).id,null);
  }
  const valid=await s.start(b,'steam');
  assert.equal(await b.ask(valid+'&openid.identity=bad',null,303,cross),'/?auth=failed');
  s.valid=false;
  assert.equal(await s.complete(b,'steam','login'),'/?auth=failed');
  const cancel=new URL(site+await s.start(a,'steam'));
  assert.equal(await a.ask('/auth/steam/callback?state='+cancel.searchParams.get('state')+'&openid.mode=cancel',null,303,cross),'/?auth=cancelled');
  const late=await s.start(a,'email');
  env.DB.db.exec('UPDATE auth_requests SET expires=0');
  assert.equal(await a.ask(late,null,303,cross),'/?auth=expired');
  assert.equal(env.DB.db.prepare('SELECT count(*) n FROM players').get().n,0);
});

test('password change drops pending link grants including any in another tab',async t=>{
  const s=provider(t),env=bindings(),a=visitor(env),b=visitor(env);
  await a.ask('/session/signup',credentials);
  await b.ask('/session/login',credentials);
  await s.complete(b,'steam','link');
  const previous=new Map(b.cookies);
  await a.ask('/security/password',{currentPassword:password,password:'a fresh pass'});
  for(const [k,v] of previous) a.cookies.set(k,v);
  await a.ask('/security/link',{password},401);
  assert.equal(env.DB.db.prepare('SELECT count(*) n FROM auth_tickets').get().n,0);
});

test('a logged-out tab cannot finish a binding or switch users, and expiring grants cannot reset credentials',async t=>{
  const s=provider(t),env=bindings(),a=visitor(env),b=visitor(env);
  const {id}=await a.ask('/session/signup',credentials);
  await a.ask('/auth/start',{provider:'steam',purpose:'login'},409);
  const link=await s.start(a,'email','link');
  const session=a.cookies.get('__Host-wasd');
  await a.ask('/session/logout',{});
  a.cookies.set('__Host-wasd',session);
  assert.equal(await a.ask(link,null,303,cross),'/?auth=expired');
  assert.equal(await s.complete(b,'email','login'),'/?auth=finish');
  await b.ask('/session/finish',{...credentials,create:true},409);
  assert.equal((await b.ask('/session/finish',{...credentials,create:false})).id,id);
  await s.complete(a,'email','reset');
  env.DB.db.exec('UPDATE auth_tickets SET expires=0');
  await a.ask('/session/reset',{password:'This cannot work'},410);
  assert.equal((await b.ask('/session')).id,id);
  await b.ask('/account',{confirm:id,password},200,{},'DELETE');
  for(const table of ['account_links','sessions','auth_requests','auth_tickets']) {
    assert.equal(env.DB.db.prepare('SELECT count(*) n FROM '+table).get().n,0);
  }
});

test('untrusted or incomplete Steam responses fail before any server exchange',async t=>{
  const s=provider(t),a=visitor(bindings());
  for(const [key,invalid] of [['openid.op_endpoint','https://invalid.example.test/'],
    ['openid.signed','op_endpoint,return_to'],['openid.response_nonce','2020-01-01T00:00:00Zexpired'],
    ['openid.return_to',site+'/api/1/auth/steam/callback']]){
    const url=new URL(site+'/api/1'+await s.start(a,'steam'));
    url.searchParams.set(key,invalid);
    assert.equal(await a.ask(url.pathname.slice('/api/1'.length)+url.search,null,303,cross),'/?auth=failed');
  }
  assert.equal(s.exchanges,0);
});
