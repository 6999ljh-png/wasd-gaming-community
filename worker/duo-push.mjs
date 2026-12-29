import {base64url,CompactEncrypt,compactDecrypt,exportJWK,generateKeyPair,importJWK,SignJWT} from 'jose';
import {bytes,first,member,rate,requireThat,run} from './db.mjs';
import {site} from './release-format.mjs';

// The endpoint is a capability. Use only known browser push services,
// never follow redirects and never log a URL or key. Match alerts stay empty.
export function pushEndpoint(value){
  if(typeof value!=='string'||value.length>2048||!value.startsWith('https://'))return false;
  let u;
  try{u=new URL(value);}catch{return false;}
  if(u.href!==value||u.username||u.password||u.port||u.hash||u.pathname.length+u.search.length<12)return false;
  const host=u.hostname;
  if(host==='fcm.googleapis.com')return /^\/(fcm\/send|wp)\/[A-Za-z0-9_:-]+$/.test(u.pathname)&&!u.search;
  if(host==='updates.push.services.mozilla.com')return /^\/wpush\/v[12]\/[A-Za-z0-9_-]+$/.test(u.pathname)&&!u.search;
  if(host==='web.push.apple.com')return /^\/[A-Za-z0-9_=-]+$/.test(u.pathname)&&!u.search;
  return /^[a-z0-9-]+\.notify\.windows\.com$/.test(host)&&u.pathname.startsWith('/w/');
}

// Use the deployment's existing sealed-secret binding as root material only.
// A separate key is derived for each purpose. No new secret in source or CI.
async function boxKey(env,label){
  requireThat(/^[0-9a-f]{64}$/.test(env.WASD_ARCHIVE_KEY||''),503);
  const root=await crypto.subtle.importKey('raw',bytes(env.WASD_ARCHIVE_KEY),'HKDF',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:bytes('wasd-webpush-v1'),info:bytes(label)},
    root,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export const seal=async(env,key,value)=>new CompactEncrypt(bytes(value)).setProtectedHeader({alg:'dir',enc:'A256GCM'})
  .encrypt(await boxKey(env,key));
export async function unseal(env,key,box){
  const {plaintext}=await compactDecrypt(box,await boxKey(env,key),{keyManagementAlgorithms:['dir'],contentEncryptionAlgorithms:['A256GCM']});
  return new TextDecoder().decode(plaintext);
}
export async function pushKey(c){
  const uid=member(c),env=c.env,db=env.DB;
  await rate(db,'duo-push/'+uid,12);
  const get=()=>first(db,'SELECT public_key AS publicKey FROM duo_push_key WHERE id=1');
  let record=await get();
  if(!record){
    const {privateKey,publicKey}=await generateKeyPair('ES256',{extractable:true});
    const pub=base64url.encode(new Uint8Array(await crypto.subtle.exportKey('raw',publicKey)));
    await run(db,'INSERT OR IGNORE INTO duo_push_key(id,public_key,sealed) VALUES(1,?,?)',
      pub,await seal(env,'vapid',JSON.stringify(await exportJWK(privateKey))));
    record=await get();
  }
  return c.json(record);
}

export async function subscription(env,ticket,push){
  if(!push)return null;
  requireThat(pushEndpoint(push.endpoint)&&typeof push.publicKey==='string');
  const config=await first(env.DB,'SELECT public_key AS key FROM duo_push_key WHERE id=1');
  requireThat(config&&config.key===push.publicKey,409);
  return seal(env,'endpoint/'+ticket,push.endpoint);
}

// Both notification types share one browser subscription and VAPID key.
export async function pushAuthorization(env,endpoint){
  requireThat(pushEndpoint(endpoint));
  const config=await first(env.DB,'SELECT public_key,sealed FROM duo_push_key WHERE id=1');
  const key=await importJWK(JSON.parse(await unseal(env,'vapid',config.sealed)),'ES256');
  const token=await new SignJWT({sub:site}).setProtectedHeader({typ:'JWT',alg:'ES256'})
    .setAudience(new URL(endpoint).origin).setExpirationTime('5m').sign(key);
  return 'vapid t='+token+', k='+config.public_key;
}

async function deliver(env,{ticket,player,push_box}){
  const endpoint=await unseal(env,'endpoint/'+ticket,push_box);
  if(!pushEndpoint(endpoint))return;
  const auth=await pushAuthorization(env,endpoint);
  const active=await first(env.DB,`SELECT watch_until FROM seats WHERE ticket=? AND player=? AND push_box=?
    AND watch_until>? AND room IS NULL`,ticket,player,push_box,Date.now());
  if(!active)return;
  const ttl=Math.max(0,Math.min(45,Math.floor((active.watch_until-Date.now())/1000)));
  if(!ttl)return;
  const response=await fetch(endpoint,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(8500),
    headers:{Authorization:auth,TTL:String(ttl),Urgency:'high'},body:new Uint8Array(0)});
  await response.body?.cancel();
  if([400,401,403,404,410].includes(response.status))await run(env.DB,
    'UPDATE seats SET push_box=NULL WHERE ticket=? AND push_box=?',ticket,push_box);
}
export function sendAlert(c,row){
  if(row?.push_box)c.executionCtx.waitUntil(deliver(c.env,row).catch(()=>{
    console.warn(JSON.stringify({event:'duo_push_unavailable'}));
  }));
}
