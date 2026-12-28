import { signal } from './live.mjs';
import {generateRegistrationOptions,verifyRegistrationResponse,
  generateAuthenticationOptions,verifyAuthenticationResponse} from '@simplewebauthn/server';
import {isoBase64URL} from '@simplewebauthn/server/helpers';
import {getCookie,setCookie} from 'hono/cookie';
import {body,bytes,clean,first,hash,id,isId,member,rate,requireThat,rows,stmt} from './db.mjs';
import {accountBatch,forget,issue,options,passkeyCookie,passwordProof,random} from './sessions.mjs';
import {site} from './release-format.mjs';

const rpID=new URL(site).hostname;
const algorithms=[-7,-257];
const lifetime=180;
const maxKeys=8;
const handle=async uid=>bytes(await hash('wasd-passkey:'+uid));
const requireSite=c=>requireThat(c.req.header('Origin')===site&&new URL(c.req.url).origin===site,403);

// An opaque HttpOnly cookie selects a short-lived, single-use ceremony. A
// registration additionally belongs to the device that just proved ownership.
async function begin(c,register) {
  requireSite(c);
  const db=c.env.DB,input=await body(c),now=Date.now(),raw=random();
  let config,label=null,session=null;
  if(register) {
    const uid=member(c);
    session=c.get('token');
    label=clean(input.label,40);
    const keys=await rows(db,'SELECT credential FROM passkeys WHERE player=?',uid);
    requireThat(keys.length<maxKeys,409);
    await passwordProof(c,input.password,'passkey-add');
    const {name}=await first(db,'SELECT name FROM players WHERE id=?',uid);
    config=await generateRegistrationOptions({rpName:'WASD',rpID,userID:await handle(uid),
      userName:name+' · '+uid.slice(0,8),userDisplayName:name,timeout:120000,
      attestationType:'none',supportedAlgorithmIDs:algorithms,
      excludeCredentials:keys.map(row=>({id:row.credential})),
      authenticatorSelection:{residentKey:'required',userVerification:'required'}});
  } else {
    requireThat(!c.get('user'),409);
    const ip=c.req.header('X-WASD-Client')||'unknown';
    await rate(db,'passkey/'+ip,ip==='unknown'?120:20);
    config=await generateAuthenticationOptions({rpID,userVerification:'required',timeout:120000});
  }
  const previous=getCookie(c,passkeyCookie)||'';
  await db.batch([
    stmt(db,'DELETE FROM passkey_requests WHERE expires<=? OR proof=?',now,await hash(previous)),
    stmt(db,'DELETE FROM account_confirmations WHERE expires<=?',now),
    stmt(db,'DELETE FROM limits WHERE expires<=?',now),
    stmt(db,`INSERT INTO passkey_requests(proof,session,challenge,label,remember,issued,expires)
      VALUES(?,?,?,?,?,?,?)`,await hash(raw),session,config.challenge,label,input.remember===false?0:1,now,now+lifetime*1000)
  ]);
  setCookie(c,passkeyCookie,raw,{...options,maxAge:lifetime});
  return c.json(config);
}

async function take(c,register) {
  requireSite(c);
  const session=c.get('token')||null;
  if(register)member(c);else requireThat(!session,409);
  const raw=getCookie(c,passkeyCookie);
  requireThat(/^[a-f0-9]{64}$/.test(raw||''),410);
  const request=await first(c.env.DB,`DELETE FROM passkey_requests WHERE proof=? AND expires>? AND session IS ?
    RETURNING challenge,session,label,remember,issued`,await hash(raw),Date.now(),session);
  forget(c,passkeyCookie);
  requireThat(request,410);
  const {response}=await body(c);
  requireThat(typeof response?.id==='string'&&response.id.length<=1400&&isoBase64URL.isBase64URL(response.id)&&
    response.id===response.rawId&&response.type==='public-key'&&response.response);
  return {request,response,expected:{response,expectedChallenge:request.challenge,expectedOrigin:site,
    expectedRPID:rpID,requireUserVerification:true}};
}
async function registerKey(c) {
  const {request,response,expected}=await take(c,true),uid=member(c),db=c.env.DB;
  const result=await verifyRegistrationResponse({...expected,supportedAlgorithmIDs:algorithms}).catch(()=>null);
  requireThat(result?.verified&&result.registrationInfo.userVerified,403);
  const {credential}=result.registrationInfo;
  requireThat(credential.id===response.id,403);
  const transports=Array.isArray(credential.transports)?credential.transports.filter(t=>
    ['usb','nfc','ble','internal','hybrid','smart-card'].includes(t)).slice(0,6):[];
  const now=Date.now(),key=id();
  const [write]=await accountBatch(db,[
    stmt(db,`INSERT INTO passkeys(id,player,credential,public_key,counter,label,transports,created,revision)
      SELECT ?,s.player,?,?,?,?,?,?,? FROM sessions s JOIN players p ON s.player=p.id
      WHERE s.token_hash=? AND s.player=? AND s.expires>? AND p.credentials_changed<=?
        AND (SELECT count(*) FROM passkeys WHERE player=?)<? RETURNING id`,key,credential.id,
      isoBase64URL.fromBuffer(credential.publicKey),credential.counter,request.label,JSON.stringify(transports),now,id(),
      request.session,uid,now,request.issued,uid,maxKeys)
  ]);
  requireThat(write.results.length,409);
  return c.json({id:key});
}
async function loginKey(c) {
  const {request,response,expected}=await take(c,false),db=c.env.DB;
  const saved=await first(db,'SELECT * FROM passkeys WHERE credential=? AND created<=?',response.id,request.issued);
  requireThat(saved&&response.response.userHandle===isoBase64URL.fromBuffer(await handle(saved.player)),403);
  const result=await verifyAuthenticationResponse({...expected,credential:{id:saved.credential,
    publicKey:isoBase64URL.toBuffer(saved.public_key),counter:saved.counter,transports:JSON.parse(saved.transports)}
  }).catch(()=>null);
  requireThat(result?.verified&&result.authenticationInfo.userVerified,403);
  // Compare and swap even for synced authenticators with a constant zero counter.
  // If the key was changed or removed, issuing the session rolls the batch back.
  const revision=id();
  return c.json(await issue(c,{uid:saved.player,remember:!!request.remember,
    passkey:{id:saved.id,issued:request.issued,revision}},[
    stmt(db,`UPDATE passkeys SET counter=?,used=?,revision=? WHERE id=? AND player=? AND revision=?`,
      result.authenticationInfo.newCounter,Date.now(),revision,saved.id,saved.player,saved.revision)
  ]));
}
async function removeKey(c) {
  const db=c.env.DB,uid=member(c),input=await body(c);
  requireThat(isId(input.id));
  const encoded=await passwordProof(c,input.password,'passkey-remove');
  const [removed]=await db.batch([
    stmt(db,`DELETE FROM passkeys WHERE id=? AND player=? AND EXISTS(SELECT 1 FROM players p
      JOIN sessions s ON s.player=p.id WHERE p.id=? AND p.password_hash=? AND s.token_hash=? AND s.expires>?)
      RETURNING id`,input.id,uid,uid,encoded,c.get('token'),Date.now()),
    stmt(db,'DELETE FROM sessions WHERE player=? AND token_hash<>? AND changes()>0',uid,c.get('token'))
  ]);
  requireThat(removed.results.length,404);
  signal(c,'account',uid);
  return c.json({success:true});
}
export function mountPasskeys(app) {
  app.post('/security/passkeys/options',c=>begin(c,true));
  app.post('/security/passkeys/register',registerKey);
  app.post('/security/passkeys/remove',removeKey);
  app.post('/auth/passkey/options',c=>begin(c,false));
  app.post('/session/passkey',loginKey);
}
