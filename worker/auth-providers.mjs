import { base64url, createRemoteJWKSet, jwtVerify } from 'jose';
import { bytes, hash, requireThat } from './db.mjs';
import { site } from './release-format.mjs';

// Public OIDC application, restricted in Access to the one-time PIN IdP, the
// exact WASD callback, code + S256 PKCE and only the openid and email scopes.
const clientId='aba74d6e988ad10b517059c19326701e481b70160a3fe0fbef9f9dd2de45a422';
const issuer='https://6999ljh.cloudflareaccess.com/cdn-cgi/access/sso/oidc/'+clientId;
const keys=createRemoteJWKSet(new URL(issuer+'/jwks'));
const steam='https://steamcommunity.com/openid/login';
const openid='http://specs.openid.net/auth/2.0';
const callback=provider=>site+'/api/1/auth/'+provider+'/callback';
const steamReturn=state=>callback('steam')+'?state='+state;
const verifier=secret=>hash('wasd-pkce:'+secret);
const nonce=secret=>hash('wasd-nonce:'+secret);
const send=(url,body)=>fetch(url,{method:'POST',body,redirect:'manual',signal:AbortSignal.timeout(9000),
  headers:{'Content-Type':'application/x-www-form-urlencoded'}});

export async function authorization(provider,state,secret) {
  if (provider==='steam') {
    const select=openid+'/identifier_select';
    return steam+'?'+new URLSearchParams({
      'openid.ns':openid,'openid.mode':'checkid_setup','openid.realm':site+'/',
      'openid.return_to':steamReturn(state),'openid.identity':select,'openid.claimed_id':select
    });
  }
  const challenge=await crypto.subtle.digest('SHA-256',bytes(await verifier(secret)));
  return issuer+'/authorization?'+new URLSearchParams({
    response_type:'code',client_id:clientId,redirect_uri:callback('email'),scope:'openid email',
    state,nonce:await nonce(secret),code_challenge_method:'S256',code_challenge:base64url.encode(new Uint8Array(challenge)),
    prompt:'login',max_age:'0',
  });
}

async function emailIdentity(query,secret,started) {
  const code=query.get('code');
  requireThat(code && code.length<=4096 && !query.has('error'));
  if(query.has('iss')) requireThat(query.get('iss')===issuer);
  const response=await send(issuer+'/token',new URLSearchParams({
    grant_type:'authorization_code',client_id:clientId,redirect_uri:callback('email'),code,
    code_verifier:await verifier(secret),
  }));
  requireThat(response.ok);
  const {id_token}=await response.json();
  const {payload}=await jwtVerify(id_token,keys,{
    issuer,audience:clientId,algorithms:['RS256'],requiredClaims:['exp','iat','sub','nonce','email'],
    maxTokenAge:'5m',clockTolerance:15,
  });
  requireThat(payload.nonce===await nonce(secret) && typeof payload.sub==='string' && payload.sub);
  if(payload.azp!==undefined || Array.isArray(payload.aud)) requireThat(payload.azp===clientId);
  // Access may omit email_verified. This issuer only permits emailed one-time PINs.
  requireThat(payload.email_verified===undefined || payload.email_verified===true);
  if(payload.auth_time!==undefined) requireThat(Number.isFinite(payload.auth_time) && payload.auth_time*1000>=started-30000);
  const {email}=payload;
  requireThat(typeof email==='string' && email.length<=254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email));
  const value=email.toLowerCase();
  const [local,domain]=value.split('@');
  return {value,label:local.slice(0,1)+'•••@'+domain};
}

async function steamIdentity(query,started) {
  const field=key=>query.get('openid.'+key);
  requireThat(field('ns')===openid && field('mode')==='id_res' && field('op_endpoint')===steam);
  requireThat(field('return_to')===steamReturn(query.get('state')));
  const identity=field('claimed_id');
  const match=/^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/.exec(identity);
  requireThat(match && identity===field('identity'));
  const signed=new Set((field('signed')||'').split(','));
  for(const k of ['op_endpoint','claimed_id','identity','return_to','response_nonce','assoc_handle']) {
    requireThat(signed.has(k) && field(k));
  }
  const timestamp=field('response_nonce').slice(0,20);
  const issued=Date.parse(timestamp);
  requireThat(field('sig') && timestamp.endsWith('Z') && issued>=started-60000 && Math.abs(Date.now()-issued)<=300000);
  const post=new URLSearchParams();
  for(const [name,value] of query) if(name.startsWith('openid.')) post.set(name,value);
  post.set('openid.mode','check_authentication');
  const response=await send(steam,post);
  requireThat(response.ok && /^is_valid:true\r?$/m.test(await response.text()));
  return {value:match[1],label:'Steam •••• '+match[1].slice(-5)};
}

export async function verifyIdentity(flow,query,secret) {
  // A signed Steam return_to includes the unique, already-consumed state.
  for(const key of query.keys()) requireThat(query.getAll(key).length===1);
  const {value,label}=flow.provider==='email'?await emailIdentity(query,secret,flow.started)
    :await steamIdentity(query,flow.started);
  return {subject:await hash('wasd-identity:'+flow.provider+':'+value),label,
    gmail:flow.provider==='email' && /@(?:gmail|googlemail)\.com$/.test(value)};
}
