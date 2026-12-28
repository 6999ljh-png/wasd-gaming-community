import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { site } from '../worker/release-format.mjs';

// Only this local integration test sees the substitute providers. The Worker
// must exchange the code, verify a signed ID token and enforce the browser
// cookies using exactly the production runtime and router.
export async function localAuth() {
  const {publicKey,privateKey}=await generateKeyPair('RS256');
  const oidcKey={...await exportJWK(publicKey),kid:'local-auth',alg:'RS256'};
  const steam='https://steamcommunity.com/openid/login';
  let oidc;
  async function provider(request) {
    const form=new URLSearchParams(await request.text());
    if(request.url===steam) {
      assert.equal(form.get('openid.mode'),'check_authentication');
      return new Response('is_valid:true\n');
    }
    assert(oidc);
    const issuer=oidc.origin+oidc.pathname.replace(/\/authorization$/,'');
    if (request.url===issuer+'/jwks') return Response.json({keys:[oidcKey]});
    assert.equal(request.url,issuer+'/token');
    assert.equal(form.get('redirect_uri'),site+'/api/1/auth/email/callback');
    const query=oidc.searchParams;
    assert.equal(createHash('sha256').update(form.get('code_verifier')).digest('base64url'),query.get('code_challenge'));
    const token=await new SignJWT({sub:'local',nonce:query.get('nonce'),email:'local@example.test'})
      .setIssuer(issuer).setAudience(query.get('client_id')).setIssuedAt().setExpirationTime('3m')
      .setProtectedHeader({alg:'RS256',kid:oidcKey.kid}).sign(privateKey);
    return Response.json({id_token:token});
  }

  async function verify(ask,headers,uid,password) {
    const post=(path,input,cookie='')=>ask('/api/1'+path,{method:'POST',headers:{...headers,cookie},body:JSON.stringify(input)});
    function extract(response,name) {
      const prefix='__Host-wasd'+name+'=';
      const token=response.headers.getSetCookie().find(c=>c.startsWith(prefix))?.split(';')[0];
      assert(token?.length===prefix.length+64,'missing browser cookie '+name);
      return token;
    }
    async function proof(provider,purpose,cookie='') {
      const start=await post('/auth/start',{provider,purpose},cookie);
      assert.equal(start.status,200);
      const target=new URL((await start.json()).url),query=target.searchParams;
      let back;
      if(provider==='email') {
        oidc=target;
        assert(target.hostname.endsWith('.cloudflareaccess.com'));
        back=new URL(query.get('redirect_uri'));
        back.searchParams.set('code','local');
        back.searchParams.set('state',query.get('state'));
      } else {
        assert.equal(target.origin+target.pathname,steam);
        const returnTo=query.get('openid.return_to');
        back=new URL(returnTo);
        const identity='https://steamcommunity.com/openid/id/76561198000000000';
        const signed={op_endpoint:steam,identity,claimed_id:identity,return_to:returnTo,
          response_nonce:new Date().toISOString().slice(0,19)+'Z'+crypto.randomUUID(),assoc_handle:'local'};
        for (const [k,v] of Object.entries({ns:query.get('openid.ns'),mode:'id_res',...signed,
          signed:Object.keys(signed).join(','),sig:'local'})) back.searchParams.set('openid.'+k,v);
      }
      assert.equal(back.origin,site);
      const result=await ask(back.pathname+back.search,{redirect:'manual',headers:{'Sec-Fetch-Site':'cross-site',
        cookie:[cookie,extract(start,'-flow')].filter(Boolean).join('; ')}});
      assert.equal(result.status,303);
      assert.equal(result.headers.get('location'),'/?auth='+({link:'link#/security',login:'done',reset:'reset'})[purpose]);
      return extract(result,purpose==='login'?'':'-proof');
    }
    for(const method of ['email','steam']) {
      const pending=await proof(method,'link',headers.cookie);
      const response=await post('/security/link',{password},headers.cookie+'; '+pending);
      assert.equal(response.status,200);
    }
    const second=await proof('steam','login');
    const active=await (await ask('/api/1/security',{headers})).json();
    assert.equal(active.links.length,2);
    assert.equal(active.sessions.length,2);
    const recovery=await proof('email','reset');
    const next=crypto.randomUUID();
    const reset=await post('/session/reset',{password:next},recovery);
    assert.equal(reset.status,200);
    assert.equal((await reset.json()).id,uid);
    for(const cookie of [headers.cookie,second]) {
      assert.equal((await (await ask('/api/1/session',{headers:{cookie}})).json()).id,null);
    }
    assert.equal((await post('/session/reset',{password:next},recovery)).status,410);
    const cookie=extract(reset,'');
    const third=await proof('email','login');
    const unbind=await post('/security/unlink',{provider:'email',password:next},cookie);
    assert.equal(unbind.status,200);
    assert.equal((await (await ask('/api/1/session',{headers:{cookie:third}})).json()).id,null);
    return {cookie,password:next};
  }
  return {provider,verify};
}
