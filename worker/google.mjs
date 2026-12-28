import { getCookie,setCookie } from 'hono/cookie';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { body,first,hash,member,rate,requireThat,stmt } from './db.mjs';
import { confirmationCookie,forget,options,random } from './sessions.mjs';

const googleKeys=createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const cookie='__Host-wasd-google';
const lifetime=10*60;
const proofOf=(secret,state)=>hash('google-state:'+secret+':'+state);
const nonceOf=(secret,state)=>hash('google-nonce:'+secret+':'+state);
const valid=s=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s);

export async function googleClient(env) {
  // A web client ID is public. Only the operator can configure the accepted audience.
  const id=env.GOOGLE_CLIENT_ID??(await first(env.DB,'SELECT client_id FROM google_auth_config WHERE id=1'))?.client_id;
  return typeof id==='string' && /^\d{3,30}-[a-z0-9-]{5,120}\.apps\.googleusercontent\.com$/.test(id)?id:null;
}

export async function googleOptions(c) {
  const {purpose:goal,action}=await body(c);
  const confirming=goal==='confirm',purpose=confirming?'link':goal;
  requireThat(['login','link','reset'].includes(purpose));
  if(confirming)requireThat(['setup','delete','passkey-add','passkey-remove','factor-add','factor-remove','factor-codes'].includes(action)&&c.get('hasPassword')===false,403);
  if(purpose==='link') member(c);
  else requireThat(!c.get('user'),409);
  const clientId=await googleClient(c.env);
  if(!clientId) return c.json({enabled:false});
  const db=c.env.DB,now=Date.now(),state=random(),secret=random();
  const addr=c.req.header('X-WASD-Client')||'unknown';
  await rate(db,'google/'+addr,addr==='unknown'?150:30);
  await db.batch([
    stmt(db,'DELETE FROM limits WHERE expires<=?',now),
    stmt(db,'DELETE FROM google_proofs WHERE expires<=?',now),
    stmt(db,`INSERT INTO google_proofs(proof,purpose,session,issued,expires,approval) VALUES(?,?,?,?,?,?)`,
      await proofOf(secret,state),purpose,c.get('token')||null,now,now+lifetime*1000,confirming?action:null)
  ]);
  setCookie(c,cookie,secret,{...options,maxAge:lifetime});
  return c.json({enabled:true,clientId,state,nonce:await nonceOf(secret,state)});
}

// The SDK returns an ID token to the local JS callback. Receive it only as a
// same-origin JSON POST. The proof cookie is never readable by JavaScript.
export async function verifyGoogle(c) {
  const {credential,state,remember}=await body(c);
  requireThat(valid(state) && typeof credential==='string' && credential.length<=16000);
  const secret=getCookie(c,cookie);
  requireThat(valid(secret),410);
  const proof=await first(c.env.DB,`DELETE FROM google_proofs WHERE proof=? AND subject IS NULL AND expires>?
    RETURNING purpose,session,issued,approval`,await proofOf(secret,state),Date.now());
  requireThat(proof && proof.session===(c.get('token')||null),410);
  forget(c,cookie);
  const audience=await googleClient(c.env);
  requireThat(audience,410);
  const verified=await jwtVerify(credential,googleKeys,{
    issuer:['https://accounts.google.com','accounts.google.com'],audience,algorithms:['RS256'],
    requiredClaims:['sub','email','email_verified','exp','iat','nonce'],maxTokenAge:'5m',clockTolerance:15
  }).catch(()=>null);
  requireThat(verified,403);
  const {payload}=verified;
  const {sub,email,azp}=payload;
  requireThat(payload.nonce===await nonceOf(secret,state) && payload.email_verified===true &&
    payload.aud===audience && (azp===undefined||azp===audience) && payload.iat*1000>=proof.issued-30000,403);
  requireThat(typeof sub==='string' && sub.length>0 && sub.length<=255 && typeof email==='string' &&
    email.length<=254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),403);
  // Never merge by email. An address may change or be reassigned.
  const subject=await hash('wasd-identity:google:'+sub);
  const label=email.slice(0,1).toLowerCase()+'•••@'+email.split('@')[1].toLowerCase();
  return {flow:{provider:'google',purpose:proof.purpose,approval:proof.approval,remember:remember===false?0:1,
    session:proof.session,started:proof.issued},identity:{subject,label}};
}

// An approval is restricted to the verified Google link, the requesting
// device and one specific operation. The browser cannot read the proof.
export async function confirmGoogle(c,flow,identity) {
  const uid=member(c),now=Date.now(),expires=now+180000,raw=random();
  requireThat(flow.purpose==='link'&&flow.approval&&flow.session===c.get('token'),403);
  const approvals=flow.approval.startsWith('factor-')?'factor_approvals':'account_confirmations';
  const saved=await first(c.env.DB,`INSERT OR REPLACE INTO ${approvals}(proof,session,identity,action,expires)
    SELECT ?,s.token_hash,l.id,?,? FROM google_links l JOIN players p ON p.id=l.player
    JOIN sessions s ON s.player=p.id WHERE l.subject=? AND p.id=? AND l.linked<=? AND p.password_enabled=0
      AND p.credentials_changed<=? AND s.token_hash=? AND s.expires>? RETURNING expires`,
    await hash(raw),flow.approval,expires,identity.subject,uid,flow.started,flow.started,flow.session,now);
  requireThat(saved,403);
  setCookie(c,confirmationCookie,raw,{...options,maxAge:180});
  return c.json({result:'confirmed',expires});
}
