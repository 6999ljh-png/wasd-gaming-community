import { signal } from './live.mjs';
import { verifyHuman } from './challenge.mjs';
import { linkTable } from './identities.mjs';
import { setCookie, getCookie } from 'hono/cookie';
import { bytes, clean, first, hash, hex, id, member, rate, requireThat, stmt } from './db.mjs';

const cookie='__Host-wasd';
export const ticketCookie='__Host-wasd-proof';
export const confirmationCookie='__Host-wasd-confirm';
export const passkeyCookie='__Host-wasd-passkey';
export const flowCookie='__Host-wasd-flow';
export const options={httpOnly:true,secure:true,sameSite:'Lax',path:'/'};
export const month=30*86400;
export const random=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
export const forget=(c,name=cookie)=>setCookie(c,name,'',{...options,maxAge:0});

export async function loadSession(c) {
  const raw=getCookie(c,cookie);
  if (!/^[a-f0-9]{64}$/.test(raw||'')) return;
  const token=await hash(raw);
  const now=Date.now();
  const session=await first(c.env.DB,`SELECT s.player,s.started,s.expires,p.password_enabled,
    (SELECT expires FROM restrictions WHERE player=s.player AND kind='mute' AND expires>?) AS muted
    FROM sessions s JOIN players p ON p.id=s.player WHERE s.token_hash=? AND s.expires>?
    AND NOT EXISTS (SELECT 1 FROM restrictions WHERE player=s.player AND kind='ban' AND expires>?)`,now,token,now,now);
  if(session) {
    c.set('token',token);
    c.set('hasPassword',!!session.password_enabled);
    c.set('sessionExpires',session.expires);
    c.set('user',session.player);
    if(session.muted) c.set('muted',session.muted);
    c.set('remember',!session.started || session.expires-session.started>86400000);
  }
}

async function derive(password,salt) {
  const key=await crypto.subtle.importKey('raw',bytes(password),'PBKDF2',false,['deriveBits']);
  return crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-512',salt:bytes(salt),iterations:100000},key,256);
}
const validPassword=p=>typeof p==='string' && p.length>=8 && p.length<=128;
async function matches(stored,password) {
  const [salt,expected]=(stored || random()+'.'+random()).split('.');
  const digest=await derive(password,salt);
  return crypto.subtle.timingSafeEqual(bytes(hex(digest)),bytes(expected)) && !!stored;
}
async function encode(password) {
  requireThat(validPassword(password));
  const salt=random();
  return salt+'.'+hex(await derive(password,salt));
}

export async function passwordProof(c,password,action='protect') {
  const uid=member(c),db=c.env.DB;
  await rate(db,action+'/'+uid,6);
  // Google-only profiles must prove the same identity again for this exact
  // action. A session alone cannot add a credential or close the account.
  if(c.get('hasPassword')===false) {
    const proof=getCookie(c,confirmationCookie);
    requireThat(/^[a-f0-9]{64}$/.test(proof||'')&&['setup','delete','passkey-add','passkey-remove'].includes(action),403);
    const used=await first(db,`DELETE FROM account_confirmations WHERE session=? AND action=? AND proof=? AND expires>?
      AND EXISTS(SELECT 1 FROM google_links WHERE id=identity AND player=?) RETURNING session`,
      c.get('token'),action,await hash(proof),Date.now(),uid);
    requireThat(used,403);
    forget(c,confirmationCookie);
    const user=await first(db,'SELECT password_hash FROM players WHERE id=? AND password_enabled=0',uid);
    requireThat(user,403);
    return user.password_hash;
  }
  const row=await first(db,'SELECT password_hash FROM players WHERE id=? AND password_enabled=1',uid);
  requireThat(validPassword(password) && await matches(row?.password_hash,password),403);
  return row.password_hash;
}

export async function initialLoginKey(db,value) {
  const name=clean(value,40).toLowerCase();
  requireThat(/^[a-z0-9_]{3,40}$/.test(name));
  const key=await hash('wasd:'+name);
  requireThat(!await first(db,'SELECT 1 FROM players WHERE login_key=?',key),409);
  return key;
}

export async function newGoogleProfile(c,input) {
  const ip=c.req.header('X-WASD-Client')||'unknown';
  await rate(c.env.DB,'auth/'+ip,ip==='unknown'?150:30);
  const name=clean(input.name,24);
  await verifyHuman(c,input.turnstile,'signup');
  // Satisfy the original schema without a usable local login. These internal
  // sentinels cannot be chosen as a login name or verified as a password.
  const uid=id(),now=Date.now(),encoded='disabled:'+random();
  const insert=stmt(c.env.DB,`INSERT INTO players(id,login_key,password_hash,name,avatar,created,seen,password_enabled)
    VALUES(?,?,?,?,?,?,?,0)`,uid,'external:'+uid,encoded,name,'wasd:'+parseInt(uid[0],16)%9,now,now);
  return {uid,encoded,insert};
}

export async function checkLogin(c,input,signup) {
  const db=c.env.DB,login=clean(input.email,254).normalize('NFKC').toLowerCase();
  requireThat((/^[a-z0-9_]{3,40}$/.test(login) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(login))
    && validPassword(input.password));
  const key=await hash('wasd:'+login);
  const addr=c.req.header('X-WASD-Client') || 'unknown';
  const requests=await rate(db,'auth/'+addr,addr==='unknown'?150:30);
  const attempts=await rate(db,'account/'+key,12,300000);
  if(signup||attempts>3||requests>8||input.turnstile) {
    await verifyHuman(c,input.turnstile,signup?'signup':'login');
  }
  if (signup) {
    const now=Date.now(),name=clean(input.name,24);
    const uid=id(),encoded=await encode(input.password);
    const insert=stmt(db,`INSERT INTO players(id,login_key,password_hash,name,avatar,created,seen)
      VALUES (?,?,?,?,?,?,?)`,uid,key,encoded,name,'wasd:'+parseInt(uid[0],16)%9,now,now);
    return {uid,encoded,insert,key};
  }
  const user=await first(db,'SELECT id,password_hash FROM players WHERE login_key=? AND password_enabled=1',key);
  requireThat(await matches(user?.password_hash,input.password),401);
  return {uid:user.id,encoded:user.password_hash};
}

function device(ua='') {
  const os=/iPhone/.test(ua)?'iPhone':/iPad/.test(ua)?'iPad':/Android/.test(ua)?'Android':
    /Windows/.test(ua)?'Windows':/Macintosh/.test(ua)?'macOS':/Linux/.test(ua)?'Linux':'';
  const browser=/MicroMessenger/.test(ua)?'WeChat':/Edg[eAiOS]*\//.test(ua)?'Edge':
    /Firefox|FxiOS/.test(ua)?'Firefox':/Chrome|CriOS/.test(ua)?'Chrome':/Safari/.test(ua)?'Safari':'';
  return [os,browser].filter(Boolean).join(' · ') || 'Web';
}

export async function accountBatch(db,statements) {
  try { return await db.batch(statements); }
  catch (error) {
    // An ownership or password change during the batch must roll back the entire sign-in.
    requireThat(!/UNIQUE constraint failed|NOT NULL constraint failed|FOREIGN KEY constraint failed/i.test(error.message),409);
    throw error;
  }
}

// The scalar subquery must return a player. A stale credential fails the NOT NULL
// constraint and rolls back the batch, including any signup, link or rotation.
export async function issue(c,{uid,encoded,link,passkey,remember=true},before=[]) {
  const db=c.env.DB,raw=random(),now=Date.now(),seconds=remember?month:86400;
  requireThat(!await first(db,"SELECT 1 FROM restrictions WHERE player=? AND kind='ban' AND expires>?",uid,now),423);
  const guard=passkey?`SELECT k.player FROM passkeys k JOIN players p ON p.id=k.player
      WHERE k.id=? AND k.player=? AND k.revision=? AND p.credentials_changed<=? AND k.created<=?`
    :link?`SELECT l.player FROM ${linkTable(link.provider)} l JOIN players p ON p.id=l.player
      WHERE l.id=? AND l.player=? AND p.credentials_changed<=? AND l.linked<=?`
    :'SELECT id FROM players WHERE id=? AND password_hash=?';
  const params=passkey?[passkey.id,uid,passkey.revision,passkey.issued,passkey.issued]:link ? [link.id,uid,link.started,link.started] : [uid,encoded];
  await accountBatch(db,[
    ...before,
    stmt(db,'DELETE FROM limits WHERE expires<?',now),
    stmt(db,'DELETE FROM auth_requests WHERE expires<=?',now),
    stmt(db,'DELETE FROM auth_tickets WHERE expires<=?',now),
    stmt(db,'DELETE FROM google_proofs WHERE expires<=?',now),
    stmt(db,'DELETE FROM sessions WHERE token_hash=? OR expires<=?',c.get('token')||'',now),
    stmt(db,`INSERT INTO sessions(token_hash,player,expires,started,public_id,device)
      VALUES (?,(${guard} AND NOT EXISTS(SELECT 1 FROM restrictions WHERE player=? AND kind='ban' AND expires>?)),?,?,?,?)`,
      await hash(raw),...params,uid,now,now+seconds*1000,now,id(),device(c.req.header('user-agent'))),
  ]);
  if(c.get('user'))signal(c,'account',c.get('user'));
  setCookie(c,cookie,raw,{...options,...(remember?{maxAge:month}:{})});
  for(const name of [flowCookie,ticketCookie,'__Host-wasd-google',confirmationCookie,passkeyCookie]) if(getCookie(c,name)) forget(c,name);
  return {id:uid};
}

// Password changes invalidate every device and pending recovery, then mint one
// new session for the browser that proved ownership. Both paths are atomic.
export async function rotate(c,{uid,previous,password,recovery,remember,loginKey=null}) {
  const db=c.env.DB, next=await encode(password);
  const proof=recovery
    ? stmt(db,`UPDATE players SET password_hash=?,credentials_changed=?,login_key=COALESCE(?,login_key),password_enabled=1
        WHERE id=? AND password_hash=? AND password_enabled=?
        AND EXISTS (SELECT 1 FROM ${linkTable(recovery.provider)} WHERE id=? AND player=?) AND credentials_changed<=?`,
      next,Date.now(),loginKey,uid,previous,loginKey?0:1,recovery.link_id,uid,recovery.issued)
    : stmt(db,`UPDATE players SET password_hash=?,credentials_changed=?,login_key=COALESCE(?,login_key),password_enabled=1
        WHERE id=? AND password_hash=? AND password_enabled=?
        AND EXISTS (SELECT 1 FROM sessions WHERE token_hash=? AND player=? AND expires>?)`,
      next,Date.now(),loginKey,uid,previous,loginKey?0:1,c.get('token'),uid,Date.now());
  const result=await issue(c,{uid,encoded:next,remember},[
    proof,
    ...(recovery?[stmt(db,'DELETE FROM passkeys WHERE player=?',uid)]:[]),
    stmt(db,'DELETE FROM sessions WHERE player=?',uid),
    stmt(db,'DELETE FROM auth_tickets WHERE link_id IN (SELECT id FROM account_links WHERE player=?)',uid),
    stmt(db,'DELETE FROM google_proofs WHERE link_id IN (SELECT id FROM google_links WHERE player=?)',uid),
  ]);
  if(uid!==c.get('user'))signal(c,'account',uid);
  return result;
}
