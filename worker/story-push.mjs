import {base64url} from 'jose';
import {encryptNotification} from '@block65/webcrypto-web-push';
import {body,bytes,first,hash,id,isId,member,rate,requireThat,rows,run,stmt} from './db.mjs';
import {pushAuthorization,pushEndpoint,seal,unseal} from './duo-push.mjs';

const route='/forum/story-push';
const clock=zone=>new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:zone});
export function quietAt(device,at,formatter){
  const {quiet_start:start,quiet_end:end,zone}=device;
  if(start==null||end==null)return false;
  const [h,m]=(formatter||clock(zone)).format(at).split(':').map(Number);
  const time=h*60+m;
  return start<end?time>=start&&time<end:time>=start||time<end;
}
// Limit provider retention to the next quiet boundary. Check actual minute
// boundaries so that even short windows or a DST transition are respected.
export function storyWindow(device){
  const formatter=device.quiet_start==null?null:clock(device.zone);
  const quiet=at=>quietAt(device,at,formatter);
  const ttl=at=>{
    if(!formatter)return 180;
    if(quiet(at))return 0;
    for(let seconds=60;seconds<=180;seconds+=60){
      const minute=at-at%60000+seconds*1000;
      if(quiet(minute))return Math.max(0,Math.floor((minute-at)/1000)-1);
    }
    return 180;
  };
  return {quiet,ttl};
}
function schedule(input){
  const {locale,zone,quiet}=input;
  requireThat(['zh-CN','zh-TW','en'].includes(locale));
  requireThat(typeof zone==='string'&&zone.length>0&&zone.length<=80);
  try{clock(zone).format(0);}catch{requireThat(false);}
  const valid=n=>Number.isInteger(n)&&n>=0&&n<1440;
  requireThat(quiet===null||(quiet&&valid(quiet.start)&&valid(quiet.end)&&quiet.start!==quiet.end));
  return [locale,zone,quiet?.start??null,quiet?.end??null];
}

// The Push API supplies unpadded Base64URL keys. Reject invalid subscriptions
// before persisting a capability or using a browser provider.
function decode(value,length){
  requireThat(typeof value==='string'&&value.length===Math.ceil(length*4/3)&&/^[\w-]+$/.test(value));
  const data=base64url.decode(value);
  requireThat(data.length===length&&base64url.encode(data)===value);
  return data;
}
async function credentials(env,device,input){
  const {subscription,publicKey}=input;
  requireThat(pushEndpoint(subscription?.endpoint)&&typeof publicKey==='string');
  const {endpoint,keys}=subscription;
  const raw=decode(keys?.p256dh,65);
  decode(keys?.auth,16);
  requireThat(raw[0]===4);
  try{await crypto.subtle.importKey('raw',raw,{name:'ECDH',namedCurve:'P-256'},false,[]);}
  catch{requireThat(false);}
  const current=await first(env.DB,'SELECT public_key FROM duo_push_key WHERE id=1');
  requireThat(current&&current.public_key===publicKey,409);
  const value={endpoint,keys:{auth:keys.auth,p256dh:keys.p256dh}};
  return [await hash([endpoint,keys.auth,keys.p256dh].join('|')),await seal(env,'story-device/'+device,JSON.stringify(value))];
}

export async function prepareStoryPush(env,device,test=false){
  const sub=JSON.parse(await unseal(env,'story-device/'+device.id,device.sealed));
  requireThat(pushEndpoint(sub.endpoint));
  // Only a type and interface language travel to the device. The app loads
  // unread stories after a tap, using the current account and fresh grants.
  const payload=bytes(JSON.stringify({v:1,kind:test?'story-test':'stories',locale:device.locale}));
  const [body,authorization]=await Promise.all([
    encryptNotification(sub,payload),pushAuthorization(env,sub.endpoint)
  ]);
  return async(ttl=180)=>{
    const result=await fetch(sub.endpoint,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(6500),
      headers:{Authorization:authorization,TTL:String(ttl),Urgency:'normal',
        Topic:test?'wasd-story-test':'wasd-stories','Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream'},body});
    const delay=result.headers.get('Retry-After');
    await result.body?.cancel().catch(()=>{});
    return {status:result.status,delay};
  };
}

async function status(c){
  const owner=member(c),token=c.get('token');
  const data=await rows(c.env.DB,`SELECT d.id,d.revision,d.added,d.locale,d.zone,d.quiet_start,d.quiet_end,
      d.session=? AS current,s.device,s.expires,
      CASE WHEN d.session=? THEN d.endpoint_hash END AS fingerprint
    FROM story_push_devices d JOIN sessions s ON d.session=s.token_hash AND s.player=d.player
    WHERE d.player=? AND s.expires>? ORDER BY current DESC,d.added DESC`,token,token,owner,Date.now());
  return c.json({owner,devices:data.map(({quiet_start:start,quiet_end:end,current,device,...item})=>({
    ...item,current:!!current,device:device||'Web',quiet:start===null?null:{start,end}
  }))});
}

export function mountStoryPush(app){
  app.get(route,status);
  app.post(route,async c=>{
    const uid=member(c),db=c.env.DB,session=c.get('token'),input=await body(c);
    requireThat(input.owner===uid,403);
    await rate(db,'story-enable/'+uid,10);
    const scheduleFields=schedule(input),device=id();
    const [fingerprint,box]=await credentials(c.env,device,input);
    const bucket=parseInt(device[0],16)%8;
    // A browser capability can be bound to only one account and one active
    // session. A new binding must never inherit an old account's pending jobs.
    await db.batch([
      stmt(db,'DELETE FROM story_push_devices WHERE session=? OR endpoint_hash=?',session,fingerprint),
      stmt(db,`INSERT INTO story_push_devices
        (id,player,session,endpoint_hash,sealed,bucket,locale,zone,quiet_start,quiet_end,added)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`,device,uid,session,fingerprint,box,bucket,...scheduleFields,Date.now())
    ]);
    return status(c);
  });
  app.put(route,async c=>{
    const uid=member(c),input=await body(c);
    requireThat(input.owner===uid,403);
    requireThat(isId(input.id)&&Number.isSafeInteger(input.revision)&&input.revision>=0);
    const updated=await first(c.env.DB,`UPDATE story_push_devices SET locale=?,zone=?,quiet_start=?,quiet_end=?,revision=revision+1
        WHERE id=? AND player=? AND session=? AND revision=? RETURNING id`,
      ...schedule(input),input.id,uid,c.get('token'),input.revision);
    requireThat(updated,409);
    return status(c);
  });
  app.delete(route,async c=>{
    const uid=member(c),{owner,id}=await body(c);
    requireThat(owner===uid,403);
    requireThat(isId(id));
    await run(c.env.DB,'DELETE FROM story_push_devices WHERE id=? AND player=?',id,uid);
    return status(c);
  });
  app.post(route+'/test',async c=>{
    const uid=member(c),db=c.env.DB,session=c.get('token'),{owner,id}=await body(c);
    requireThat(owner===uid,403);
    requireThat(isId(id));
    await rate(db,'story-test/'+uid,4);
    const now=Date.now();
    const device=await first(db,`UPDATE story_push_devices SET tested=?
      WHERE id=? AND player=? AND session=? AND tested<=? RETURNING id,sealed,locale`,now,id,uid,session,now-60000);
    if(!device){
      requireThat(await first(db,'SELECT 1 FROM story_push_devices WHERE id=? AND player=? AND session=?',id,uid,session),404);
      requireThat(false,429);
    }
    // Self-test is an explicit button, independent of the quiet period.
    let response;
    try{
      const send=await prepareStoryPush(c.env,device,true);
      if(await first(db,'SELECT 1 FROM story_push_devices WHERE id=? AND player=? AND session=?',id,uid,session))
        response=await send(60);
    }catch{requireThat(false,503);}
    requireThat(response,404);
    if([404,410].includes(response.status)){
      await run(db,'DELETE FROM story_push_devices WHERE id=? AND player=?',id,uid);
      requireThat(false,410);
    }
    requireThat(response.status!==429,429);
    requireThat(response.status>=200&&response.status<300,503);
    return c.json({accepted:true});
  });
}
