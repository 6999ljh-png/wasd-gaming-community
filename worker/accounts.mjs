import { ownerEligible } from './moderation.mjs';
import { clearTicket } from './identities.mjs';
import { googleClient } from './google.mjs';
import { getCookie } from 'hono/cookie';
import { body, first, member, myProfile, rate, requireThat, rows, run, stmt } from './db.mjs';
import { checkLogin, flowCookie, forget, issue, loadSession, month, passwordProof, rotate, ticketCookie } from './sessions.mjs';
import { collectImages } from './images.mjs';

export function mountAccounts(app) {
  app.use('*',async(c,next)=>{await loadSession(c);await next();});
  app.get('/session', c=>c.json({id:c.get('user')||null}));
  app.get('/auth/user',async c=>{
    const uid=member(c),db=c.env.DB;
    const [player,canModerate]=await Promise.all([myProfile(db,uid),ownerEligible(db,uid)]);
    return c.json({user:{...player,canModerate,mutedUntil:c.get('muted')||0}});
  });
  app.post('/session/logout',async c=>{
    const db=c.env.DB,token=c.get('token');
    if(token) await run(db,'DELETE FROM sessions WHERE token_hash=?',token);
    forget(c);
    if (getCookie(c,ticketCookie)) {
      await clearTicket(db,getCookie(c,ticketCookie));
      forget(c,ticketCookie);
    }
    if (getCookie(c,flowCookie)) forget(c,flowCookie);
    if (getCookie(c,'__Host-wasd-google')) forget(c,'__Host-wasd-google');
    return c.json({success:true});
  });
  const passwordAction=signup=>async c=>{
    const input=await body(c);
    const {uid,encoded,insert}=await checkLogin(c,input,signup);
    const result=await issue(c,{uid,encoded,remember:input.remember!==false},insert?[insert]:[]);
    if(!signup) await collectImages(c.env);
    return c.json(result);
  };
  app.post('/session/signup',passwordAction(true));
  app.post('/session/login',passwordAction(false));

  app.get('/security',async c=>{
    const db=c.env.DB,uid=member(c),token=c.get('token'),now=Date.now();
    // Pre-upgrade sessions have no public ID. Never expose a cookie or its hash.
    await run(db,'UPDATE sessions SET public_id=lower(hex(randomblob(16))) WHERE player=? AND public_id IS NULL',uid);
    const [links,devices,google]=await Promise.all([
      rows(db,`SELECT provider,label,linked FROM account_links WHERE player=?
        UNION ALL SELECT provider,label,linked FROM google_links WHERE player=? ORDER BY provider`,uid,uid),
      rows(db,`SELECT public_id AS id, device, started, expires, token_hash=? AS current
        FROM sessions WHERE player=? AND expires>? ORDER BY current DESC, started DESC`,token,uid,now),
      googleClient(c.env)
    ]);
    return c.json({links,canModerate:await ownerEligible(db,uid),google:!!google,sessions:devices.map(d=>({...d,current:!!d.current,device:d.device||'Web',
      started:d.started??d.expires-month*1000}))});
  });

  app.post('/security/revoke',async c=>{
    const db=c.env.DB,uid=member(c),token=c.get('token'),{id}=await body(c);
    await rate(db,'revoke/'+uid,30);
    if(id==='others') {
      await run(db,'DELETE FROM sessions WHERE player=? AND token_hash<>?',uid,token);
    } else {
      requireThat(typeof id==='string' && /^[a-f0-9-]{32,36}$/.test(id));
      const target=await first(db,'SELECT token_hash FROM sessions WHERE player=? AND public_id=?',uid,id);
      requireThat(target,404);
      requireThat(target.token_hash!==token);
      await run(db,'DELETE FROM sessions WHERE player=? AND public_id=? AND token_hash<>?',uid,id,token);
    }
    return c.json({success:true});
  });

  app.post('/security/password',async c=>{
    const uid=member(c),{currentPassword,password}=await body(c);
    const previous=await passwordProof(c,currentPassword);
    requireThat(password!==currentPassword);
    await rotate(c,{uid,previous,password,remember:c.get('remember')});
    return c.json({success:true});
  });

  app.delete('/account',async c=>{
    const uid=member(c),db=c.env.DB,data=await body(c);
    requireThat(data.confirm===uid);
    const password=await passwordProof(c,data.password,'delete');
    // Recheck the password snapshot and current device inside the deletion
    // transaction. A session revoked while PBKDF2 ran must not remove any data.
    const guarded=(query,...args)=>stmt(db,query+` AND EXISTS (SELECT 1 FROM players p JOIN sessions s ON p.id=s.player
      WHERE p.id=? AND p.password_hash=? AND s.token_hash=? AND s.expires>?)`,...args,uid,password,c.get('token'),Date.now());
    const results=await db.batch([
      guarded('INSERT OR IGNORE INTO image_cleanup(path,due) SELECT path,0 FROM uploads WHERE player=?',uid),
      guarded('DELETE FROM seats WHERE room=(SELECT room FROM seats WHERE player=?)',uid),
      guarded('DELETE FROM notices WHERE target IN (SELECT id FROM posts WHERE author=? UNION ALL SELECT id FROM events WHERE host=?)',uid,uid),
      guarded('DELETE FROM players WHERE id=?',uid)
    ]);
    requireThat(results.at(-1).meta.changes,409);
    await collectImages(c.env);
    forget(c);
    return c.json({success:true});
  });
}
