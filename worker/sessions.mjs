import {claimNumber} from './wasd-numbers.mjs';
import { device, event, recordLogin } from './security-events.mjs';
import { checkNickname } from './screen.mjs';
import { checkFactor } from './factor-proof.mjs';
import { signal } from './live.mjs';
import { verifyHuman } from './challenge.mjs';
import { linkTable } from './identities.mjs';
import { setCookie, getCookie } from 'hono/cookie';
import { body, bytes, clean, first, hash, hex, id, member, rate, requireThat, run, stmt } from './db.mjs';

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
    requireThat(/^[a-f0-9]{64}$/.test(proof||'')&&['setup','delete','passkey-add','passkey-remove','factor-add','factor-remove','factor-codes'].includes(action),403);
    const approvals=action.startsWith('factor-')?'factor_approvals':'account_confirmations';
    const used=await first(db,`DELETE FROM ${approvals} WHERE session=? AND action=? AND proof=? AND expires>?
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
  checkNickname(name);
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
    checkNickname(name);
    const uid=id(),encoded=await encode(input.password);
    const insert=stmt(db,`INSERT INTO players(id,login_key,password_hash,name,avatar,created,seen)
      VALUES (?,?,?,?,?,?,?)`,uid,key,encoded,name,'wasd:'+parseInt(uid[0],16)%9,now,now);
    return {uid,encoded,insert,key};
  }
  const user=await first(db,'SELECT id,password_hash FROM players WHERE login_key=? AND password_enabled=1',key);
  if(!await matches(user?.password_hash,input.password)) {
    const failures=await rate(db,'failed-password/'+key,30,300000);
    if(user&&failures===3) {
      await event(c,user.id,'failed').run();
      signal(c,'account',user.id);
    }
    requireThat(false,401);
  }
  return {uid:user.id,encoded:user.password_hash};
}

export async function accountBatch(db,statements) {
  try { return await db.batch(statements); }
  catch (error) {
    // An ownership or password change during the batch must roll back the entire sign-in.
    requireThat(!/UNIQUE constraint failed|NOT NULL constraint failed|FOREIGN KEY constraint failed/i.test(error.message),409);
    throw error;
  }
}

// Return a single owner only while the credential and its version are valid.
// A missing owner fails the NOT NULL constraint and rolls back the whole batch.
function credential({uid,encoded,link,passkey,second}) {
  if(second) {
    const bound=second.source==='password'?'p.password_enabled=1':second.source==='passkey'
      ? 'EXISTS(SELECT 1 FROM passkeys k WHERE k.id=r.identity AND k.player=p.id)'
      : `EXISTS(SELECT 1 FROM ${linkTable(second.source)} l WHERE l.id=r.identity AND l.player=p.id)`;
    return [`SELECT p.id FROM second_requests r JOIN factors f ON f.version=r.version JOIN players p ON p.id=f.player
      WHERE r.proof=? AND p.id=? AND r.expires>? AND p.credentials_changed=r.epoch AND ${bound}`,
      [second.proof,uid,Date.now()]];
  }
  if(passkey)return [`SELECT k.player FROM passkeys k JOIN players p ON p.id=k.player
    WHERE k.id=? AND k.player=? AND k.revision=? AND p.credentials_changed<=? AND k.created<=?`,
    [passkey.id,uid,passkey.revision,passkey.issued,passkey.issued]];
  if(link)return [`SELECT l.player FROM ${linkTable(link.provider)} l JOIN players p ON p.id=l.player
    WHERE l.id=? AND l.player=? AND p.credentials_changed<=? AND l.linked<=?`,
    [link.id,uid,link.started,link.started]];
  return ['SELECT id FROM players WHERE id=? AND password_hash=?',[uid,encoded]];
}

const validToken=raw=>/^[a-f0-9]{64}$/.test(raw||'');
export const secondCookie='__Host-wasd-second',appealCookie='__Host-wasd-appeal';
export async function cancelSecond(c) {
  const access=getCookie(c,appealCookie);
  if(validToken(access)){
    await run(c.env.DB,'DELETE FROM appeal_access WHERE proof=?',await hash(access));
    forget(c,appealCookie);
  }
  const raw=getCookie(c,secondCookie);
  if(validToken(raw)) {
    await run(c.env.DB,'DELETE FROM second_requests WHERE proof=?',await hash(raw));
    forget(c,secondCookie);
  }
}

export async function issue(c,request,before=[]) {
  const {uid,link,passkey,second,approved,signup,reset,changed,finish,remember=true}=request;
  const db=c.env.DB,raw=random(),now=Date.now(),seconds=remember?month:86400;
  const [guard,params]=credential(request);
  const state=await first(db,`SELECT (SELECT version FROM factors WHERE player=?) AS factor,
    (SELECT expires FROM restrictions WHERE player=? AND kind='ban' AND expires>?) AS ban`,uid,uid,now);
  const primary=!second&&!signup&&!reset&&!changed&&!finish;
  if(primary&&state.factor) {
    requireThat(!c.get('user'),409);
    const source=link?.provider||(passkey?'passkey':'password');
    await accountBatch(db,[
      ...before,
      stmt(db,'DELETE FROM second_requests WHERE expires<=? OR proof=?',now,await hash(getCookie(c,secondCookie)||'')),
      stmt(db,`INSERT INTO second_requests(proof,version,remember,source,identity,epoch,expires)
        VALUES(?,(SELECT version FROM factors WHERE version=? AND player=(${guard})),?,?,?,
          (SELECT credentials_changed FROM players WHERE id=?),?)`,await hash(raw),state.factor,...params,
        +remember,source,passkey?.id||link?.id||null,uid,now+180000)
    ]);
    setCookie(c,secondCookie,raw,{...options,maxAge:180});
    return {next:'second'};
  }
  // A sign-in with no validated second step is only valid while the factor is
  // still absent. A logged-in password change also rechecks the current session.
  const version=changed?state.factor:approved?.version??null;
  requireThat(version===state.factor,409);
  const approvedOwner=guard+' AND (SELECT version FROM factors WHERE player=?) IS ?';
  const args=[...params,uid,version];
  const consumed=second?[stmt(db,'DELETE FROM second_requests WHERE proof=?',second.proof)]:[];
  if(state.ban) {
    if(primary||second) {
      await accountBatch(db,[
        ...before,
        stmt(db,'DELETE FROM appeal_access WHERE expires<=? OR player=?',now,uid),
        stmt(db,`INSERT INTO appeal_access(proof,player,until_time,epoch,expires)
          VALUES(?,(${approvedOwner}),?,(SELECT credentials_changed FROM players WHERE id=?),?)`,
          await hash(raw),...args,state.ban,uid,now+600000),
        ...consumed
      ]);
      setCookie(c,appealCookie,raw,{...options,maxAge:600});
      if(second)forget(c,secondCookie);
    }
    requireThat(false,423);
  }
  const browser=await recordLogin(c,uid,{signup,reset,changed,backup:approved?.backup,remember});
  await accountBatch(db,[
    ...before,
    ...(signup?[claimNumber(db,uid)]:[]),
    stmt(db,'DELETE FROM limits WHERE expires<?',now),
    stmt(db,'DELETE FROM auth_requests WHERE expires<=?',now),
    stmt(db,'DELETE FROM auth_tickets WHERE expires<=?',now),
    stmt(db,'DELETE FROM google_proofs WHERE expires<=?',now),
    stmt(db,'DELETE FROM second_requests WHERE expires<=?',now),
    stmt(db,'DELETE FROM appeal_access WHERE expires<=? OR player=?',now,uid),
    stmt(db,'DELETE FROM content_checks WHERE expires<=?',now),
    stmt(db,"UPDATE restriction_appeals SET detail='' WHERE until_time<=? AND detail<>''",now),
    stmt(db,'DELETE FROM sessions WHERE token_hash=? OR expires<=?',c.get('token')||'',now),
    stmt(db,`INSERT INTO sessions(token_hash,player,expires,started,public_id,device,browser_digest)
      VALUES (?,(${approvedOwner} AND NOT EXISTS(SELECT 1 FROM restrictions WHERE player=? AND kind='ban' AND expires>?)),?,?,?,?,?)`,
      await hash(raw),...args,uid,now,now+seconds*1000,now,id(),device(c.req.header('user-agent')),browser.digest),
    ...consumed,...browser.commands
  ]);
  if(!signup||c.get('user'))signal(c,'account',uid,c.get('user'));
  setCookie(c,cookie,raw,{...options,...(remember?{maxAge:month}:{})});
  browser.rememberBrowser();
  for(const name of [flowCookie,ticketCookie,'__Host-wasd-google',confirmationCookie,passkeyCookie,secondCookie,appealCookie])
    if(getCookie(c,name))forget(c,name);
  return {id:uid};
}

export async function completeSecond(c) {
  const raw=getCookie(c,secondCookie),db=c.env.DB;
  requireThat(!c.get('user')&&validToken(raw),410);
  const {code}=await body(c);
  const second=await first(db,`UPDATE second_requests SET attempts=attempts+1
    WHERE proof=? AND expires>? AND attempts<5 RETURNING proof,version,remember,source`,await hash(raw),Date.now());
  requireThat(second,410);
  const row=await first(db,'SELECT player FROM factors WHERE version=?',second.version);
  requireThat(row,410);
  // Check ownership before consuming a one-time code. The session write
  // repeats this check inside its own transaction.
  const [guard,params]=credential({uid:row.player,second});
  requireThat(await first(db,guard,...params),410);
  const approved=await checkFactor(c,row.player,code,second.version);
  return c.json(await issue(c,{uid:row.player,second,approved,remember:!!second.remember}));
}

// Password changes invalidate every device and pending recovery, then mint one
// new session for the browser that proved ownership. Both paths are atomic.
export async function rotate(c,{uid,previous,password,recovery,remember,loginKey=null,approved}) {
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
  return issue(c,{uid,encoded:next,remember,approved,reset:!!recovery,changed:!recovery},[
    proof,
    ...(recovery?[stmt(db,'DELETE FROM passkeys WHERE player=?',uid)]:[]),
    stmt(db,'DELETE FROM second_requests WHERE version IN (SELECT version FROM factors WHERE player=?)',uid),
    stmt(db,'DELETE FROM known_browsers WHERE player=?',uid),
    stmt(db,'DELETE FROM sessions WHERE player=?',uid),
    stmt(db,'DELETE FROM auth_tickets WHERE link_id IN (SELECT id FROM account_links WHERE player=?)',uid),
    stmt(db,'DELETE FROM google_proofs WHERE link_id IN (SELECT id FROM google_links WHERE player=?)',uid),
  ]);
}
