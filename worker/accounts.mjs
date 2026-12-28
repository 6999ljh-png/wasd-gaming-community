import { setCookie, getCookie } from 'hono/cookie';
import { body, bytes, clean, first, hash, hex, id, member, myProfile, rate, requireThat, run, stmt } from './db.mjs';

import { collectImages } from './images.mjs';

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
}
export function mountAccounts(app) {
  app.use('*',async(c,next)=>{await load(c);await next();});
  app.get('/session', c=>c.json({id:c.get('user')||null}));
  app.get('/auth/user',async c=>c.json({user:await myProfile(c.env.DB,member(c))}));
  app.post('/session/logout',async c=>{
    const token=c.get('token');
    if(token) await run(c.env.DB,'DELETE FROM sessions WHERE token_hash=?',token);
    setCookie(c,cookie,'',{...options,maxAge:0});
    return c.json({success:true});
  });
  const passwordAction=signup=>async c=>{
    const db=c.env.DB, input=await body(c);
    const login=clean(input.email,254).normalize('NFKC').toLowerCase();
    const {password}=input;
    requireThat((/^[a-z0-9_]{3,40}$/.test(login) ||
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(login)) &&
      typeof password==='string' && password.length>=8 && password.length<=128);
    const now=Date.now(), key=await hash('wasd:'+login);
    const addr=c.req.header('X-WASD-Client') || 'unknown';
    await rate(db,'auth/'+addr,addr==='unknown'?150:30);
    await rate(db,'account/'+key,12,300000);
    let uid;
    if (signup) {
      const name=clean(input.name,24);
      const salt=random(), encoded=salt+'.'+hex(await derive(password,salt));
      uid=id();
      const inserted=await first(db,`INSERT INTO players(id,login_key,password_hash,name,avatar,created,seen)
        VALUES(?,?,?,?,?,?,?)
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
    if(!signup) await collectImages(c.env);
    setCookie(c,cookie,token,{...options,maxAge:month});
    return c.json({id:uid});
  };
  app.post('/session/signup',passwordAction(true));
  app.post('/session/login',passwordAction(false));
  app.delete('/account',async c=>{
    const uid=member(c), db=c.env.DB, data=await body(c);
    requireThat(data.confirm===uid);
    const player=await first(db,'SELECT password_hash FROM players WHERE id=?',uid);
    requireThat(player?.password_hash,403);
    await rate(db,'delete/'+uid,6);
    requireThat(typeof data.password==='string' && data.password.length<=128 && await matches(player.password_hash,data.password),403);
    await db.batch([
      stmt(db,'INSERT OR IGNORE INTO image_cleanup(path,due) SELECT path,0 FROM uploads WHERE player=?',uid),
      stmt(db,'DELETE FROM seats WHERE room=(SELECT room FROM seats WHERE player=?)',uid),
      stmt(db,`DELETE FROM notices WHERE target IN (SELECT id FROM posts WHERE author=? UNION ALL SELECT id FROM events WHERE host=?)`,uid,uid),
      stmt(db,'DELETE FROM players WHERE id=?',uid)
    ]);
    await collectImages(c.env);
    setCookie(c,cookie,'',{...options,maxAge:0});
    return c.json({success:true});
  });
}
