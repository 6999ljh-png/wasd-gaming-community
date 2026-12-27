import { setCookie, getCookie } from 'hono/cookie';
import { body, bytes, clean, first, hash, hex, id, member, myProfile, rate, requireThat, run, stmt } from './db.mjs';

// Port of WASD's established first-party account and per-device session contract.
// Only Sites dispatch owns its identity headers, OAuth routes and authentication cookies.
const cookie = '__Host-wasd';
const month = 30 * 86400;
const options = { httpOnly:true, secure:true, sameSite:'Lax', path:'/' };
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
async function derive(password, salt) {
  const key=await crypto.subtle.importKey('raw',bytes(password),'PBKDF2',false,['deriveBits']);
  return crypto.subtle.deriveBits({ name:'PBKDF2', hash:'SHA-512', salt:bytes(salt), iterations:100000 },key,256);
}
async function matches(stored,password) {
  const [salt,expected] = (stored || random()+'.'+random()).split('.');
  const digest=await derive(password,salt);
  return crypto.subtle.timingSafeEqual(bytes(hex(digest)), bytes(expected)) && !!stored;
}
async function load(c) {
  const raw = getCookie(c,cookie);
  const db=c.env.DB;
  if (/^[a-f0-9]{64}$/.test(raw||'')) {
    const token=await hash(raw);
    c.set('token',token);
    const stored=await first(db,'SELECT player FROM sessions WHERE token_hash=? AND expires>?',token,Date.now());
    if(stored) {c.set('user',stored.player);return;}
  }
  const site=c.req.header('oai-authenticated-user-id');
  if(!site && !c.env.WASD_IDENTITY) return;
  const identity=c.env.WASD_IDENTITY || await hash('dispatch:'+site);
  c.set('identity',identity);
  const linked=await first(db,'SELECT id FROM players WHERE site_identity=?',identity);
  if(linked) c.set('user',linked.id);
}
export function mountAccounts(app) {
  app.use('*',async(c,next)=>{await load(c);await next();});
  app.get('/session', c=>c.json({id:c.get('user')||null,site:!!c.get('identity')}));
  app.get('/auth/user',async c=>c.json({user:await myProfile(c.env.DB,member(c)),site:!!c.get('identity')}));
  app.post('/session/logout',async c=>{
    const token=c.get('token');
    if(token) await run(c.env.DB,'DELETE FROM sessions WHERE token_hash=?',token);
    setCookie(c,cookie,'',{...options,maxAge:0});
    return c.json({success:true,site:!!c.get('identity')});
  });
  app.post('/session/claim',async c=>{
    const db=c.env.DB, identity=c.get('identity');
    requireThat(identity,401);
    const name=clean((await body(c)).name,24);
    const uid=id(),now=Date.now();
    await run(db,`INSERT INTO players(id,site_identity,name,avatar,created,seen)
      SELECT ?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM wasd_publication WHERE origin IS NOT NULL)
      ON CONFLICT(site_identity) DO NOTHING`,uid,identity,name,'wasd:'+parseInt(uid[0],16)%9,now,now);
    const player=await first(db,'SELECT id FROM players WHERE site_identity=?',identity);
    requireThat(player,503);
    return c.json({id:player.id,site:true});
  });
  const passwordAction=signup=>async c=>{
    const db=c.env.DB, input=await body(c);
    const login=clean(input.email,254).normalize('NFKC').toLowerCase();
    const {password}=input;
    requireThat((/^[a-z0-9_]{3,40}$/.test(login) ||
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(login)) &&
      typeof password==='string' && password.length>=8 && password.length<=128);
    const now=Date.now(), key=await hash('wasd:'+login);
    const addr=c.env.WASD_RATE_KEY || c.req.header('CF-Connecting-IP') || 'unknown';
    await rate(db,'auth/'+addr,addr==='unknown'?150:30);
    await rate(db,'account/'+key,12,300000);
    let uid;
    if (signup) {
      const name=clean(input.name,24);
      const salt=random(), encoded=salt+'.'+hex(await derive(password,salt));
      uid=id();
      const inserted=await first(db,`INSERT INTO players(id,login_key,password_hash,name,avatar,created,seen)
        SELECT ?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM wasd_publication WHERE origin IS NOT NULL)
        ON CONFLICT(login_key) DO NOTHING RETURNING id`,
        uid,key,encoded,name,'wasd:'+parseInt(uid[0],16)%9,now,now);
      requireThat(inserted,409);
    } else {
      const user=await first(db,'SELECT id,password_hash FROM players WHERE login_key=?',key);
      requireThat(await matches(user?.password_hash,password),401);
      uid=user.id;
    }
    const token=random();
    await db.batch([
      stmt(db,'DELETE FROM limits WHERE expires<?',now),
      stmt(db,'DELETE FROM sessions WHERE token_hash=? OR expires<=?',c.get('token')||'',now),
      stmt(db,'INSERT INTO sessions(token_hash,player,expires) VALUES (?,?,?)',await hash(token),uid,now+month*1000)
    ]);
    setCookie(c,cookie,token,{...options,maxAge:month});
    return c.json({id:uid});
  };
  app.post('/session/signup',passwordAction(true));
  app.post('/session/login',passwordAction(false));
  app.delete('/account',async c=>{
    const uid=member(c), db=c.env.DB, data=await body(c);
    requireThat(data.confirm===uid);
    const player=await first(db,'SELECT password_hash FROM players WHERE id=?',uid);
    if(player.password_hash) {
      await rate(db,'delete/'+uid,6);
      requireThat(typeof data.password==='string' && data.password.length<=128 && await matches(player.password_hash,data.password),403);
    } else requireThat(c.get('identity'),403);
    const media=(await stmt(db,'SELECT path FROM uploads WHERE player=?',uid).all()).results;
    await db.batch([
      stmt(db,'DELETE FROM seats WHERE room=(SELECT room FROM seats WHERE player=?)',uid),
      stmt(db,`DELETE FROM notices WHERE target IN (SELECT id FROM posts WHERE author=? UNION ALL SELECT id FROM events WHERE host=?)`,uid,uid),
      stmt(db,'DELETE FROM players WHERE id=?',uid)
    ]);
    for(let i=0;i<media.length;i+=500) await c.env.BUCKET.delete(media.slice(i,i+500).map(row=>row.path));
    setCookie(c,cookie,'',{...options,maxAge:0});
    return c.json({success:true,site:!!c.get('identity')});
  });
}
