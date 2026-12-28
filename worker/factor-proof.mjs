import { Secret, TOTP } from 'otpauth';
import { bytes, first, hash, hex, rate, requireThat } from './db.mjs';

export const factorReady=env=>/^[0-9a-f]{64}$/.test(env.WASD_TOTP_KEY||'');
const unpack=hex=>Uint8Array.from(hex.match(/../g),byte=>parseInt(byte,16));
async function wrappingKey(env) {
  requireThat(factorReady(env),503);
  return crypto.subtle.importKey('raw',unpack(env.WASD_TOTP_KEY),'AES-GCM',false,['encrypt','decrypt']);
}
const cipher=(iv,uid,version)=>({name:'AES-GCM',iv,additionalData:bytes('wasd:totp:v1:'+uid+':'+version)});
const totp=(uid,secret)=>new TOTP({issuer:'WASD',label:uid.slice(0,12),algorithm:'SHA1',digits:6,period:30,secret});

export async function authenticator(env,uid,version) {
  const secret=new Secret({size:20}),iv=crypto.getRandomValues(new Uint8Array(12));
  const sealed=hex(iv)+hex(await crypto.subtle.encrypt(cipher(iv,uid,version),await wrappingKey(env),bytes(secret.base32)));
  return {sealed,manual:secret.base32,uri:totp(uid,secret).toString()};
}

export async function checkStep(env,uid,{version,sealed},token) {
  requireThat(typeof token==='string'&&/^\d{6}$/.test(token),422);
  const key=await wrappingKey(env);
  const value=await crypto.subtle.decrypt(cipher(unpack(sealed.slice(0,24)),uid,version),key,unpack(sealed.slice(24))).catch(()=>null);
  requireThat(value,503);
  const timestamp=Date.now();
  const delta=totp(uid,Secret.fromBase32(new TextDecoder().decode(value))).validate({token,timestamp,window:1});
  requireThat(delta!==null,422);
  return Math.floor(timestamp/30000)+delta;
}

const recoveryDigest=(version,value)=>hash('wasd:recovery:'+version+':'+value);
export async function recoverySet(version) {
  const raw=Array.from({length:8},()=>hex(crypto.getRandomValues(new Uint8Array(12))));
  const digests=JSON.stringify(await Promise.all(raw.map(x=>recoveryDigest(version,x))));
  return {digests,codes:raw.map(x=>x.match(/.{6}/g).join('-').toUpperCase())};
}

// Consume before making any account change. Identical submissions cannot
// both succeed, including on different Workers or for different login flows.
export async function checkFactor(c,uid,code,expected=null) {
  const db=c.env.DB;
  const factor=await first(db,'SELECT version,sealed FROM factors WHERE player=?',uid);
  if(expected)requireThat(factor?.version===expected,410);
  if(!factor)return null;
  requireThat(code,412);
  await rate(db,'factor/'+uid,8,300000);
  requireThat(typeof code==='string'&&code.length<=48,422);
  const token=code.toLowerCase().replace(/[\s-]/g,'');
  const {version}=factor;
  const backup=/^[a-f0-9]{24}$/.test(token);
  if(backup) {
    const used=await first(db,'DELETE FROM recovery_codes WHERE version=? AND digest=? RETURNING version',
      version,await recoveryDigest(version,token));
    requireThat(used,422);
  } else {
    const step=await checkStep(c.env,uid,factor,token);
    const used=await first(db,'UPDATE factors SET last_step=? WHERE version=? AND last_step<? RETURNING version',step,version,step);
    requireThat(used,422);
  }
  return {version,backup};
}
