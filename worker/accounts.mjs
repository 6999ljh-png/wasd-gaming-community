import { acknowledge, securitySummary } from './security-events.mjs';
import { signal } from './live.mjs';
import { ownerEligible } from './moderation.mjs';
import { clearTicket } from './identities.mjs';
import { googleClient } from './google.mjs';
import { getCookie } from 'hono/cookie';
import { body, first, member, myProfile, rate, requireThat, rows, run, stmt } from './db.mjs';
import { cancelSecond, checkLogin, confirmationCookie, flowCookie, forget, initialLoginKey, issue, passkeyCookie, loadSession, month, passwordProof, rotate, ticketCookie } from './sessions.mjs';
import { collectImages } from './images.mjs';

async function revokeSessions(db,c,uid,token,device) {
  const condition='player=? AND token_hash<>?'+(device?' AND public_id=?':'');
  const args=device?[uid,token,device]:[uid,token];
  const [invites]=await db.batch([
    stmt(db,`SELECT recipient FROM duo_invites WHERE sender=? AND sender_session IN
      (SELECT token_hash FROM sessions WHERE ${condition})`,uid,...args),
    // Forget the revoked device for future login notifications. Older
    // sessions have no digest, so revoking all others defaults to forgetting.
    device
      ? stmt(db,`DELETE FROM known_browsers WHERE player=? AND digest IN
          (SELECT browser_digest FROM sessions WHERE ${condition})`,uid,...args)
      : stmt(db,`DELETE FROM known_browsers WHERE player=? AND digest<>
          coalesce((SELECT browser_digest FROM sessions WHERE token_hash=? AND player=?),'')`,uid,token,uid),
    ...(!device?[stmt(db,'DELETE FROM second_requests WHERE version IN (SELECT version FROM factors WHERE player=?)',uid)]:[]),
    stmt(db,'DELETE FROM sessions WHERE '+condition,...args)
  ]);
  if(invites.results.length)signal(c,'party',invites.results[0].recipient);
}

export function mountAccounts(app) {
  app.use('*',async(c,next)=>{await loadSession(c);await next();});
  app.get('/session', c=>c.json({id:c.get('user')||null}));
  app.get('/auth/user',async c=>{
    const uid=member(c),db=c.env.DB;
    const [player,canModerate]=await Promise.all([myProfile(db,uid),ownerEligible(db,uid)]);
    return c.json({user:{...player,canModerate,hasPassword:c.get('hasPassword'),mutedUntil:c.get('muted')||0}});
  });
  app.post('/session/logout',async c=>{
    const db=c.env.DB,token=c.get('token');
    if(token){
      const [invites]=await db.batch([
        stmt(db,'SELECT recipient FROM duo_invites WHERE sender_session=?',token),
        stmt(db,'DELETE FROM sessions WHERE token_hash=?',token)
      ]);
      if(invites.results.length)signal(c,'party',invites.results[0].recipient);
      signal(c,'account',c.get('user'));
    }
    forget(c);
    await cancelSecond(c);
    if (getCookie(c,ticketCookie)) {
      await clearTicket(db,getCookie(c,ticketCookie));
      forget(c,ticketCookie);
    }
    for(const name of [flowCookie,confirmationCookie,passkeyCookie])if(getCookie(c,name))forget(c,name);
    if (getCookie(c,'__Host-wasd-google')) forget(c,'__Host-wasd-google');
    return c.json({success:true});
  });
  const passwordAction=signup=>async c=>{
    const input=await body(c);
    const {uid,encoded,insert}=await checkLogin(c,input,signup);
    const result=await issue(c,{uid,encoded,signup,remember:input.remember!==false},insert?[insert]:[]);
    if(!signup&&result.id) await collectImages(c.env);
    return c.json(result);
  };
  app.post('/session/signup',passwordAction(true));
  app.post('/session/login',passwordAction(false));

  app.post('/security/acknowledge',acknowledge);
  app.get('/security',async c=>{
    const db=c.env.DB,uid=member(c),token=c.get('token'),now=Date.now();
    // Pre-upgrade sessions have no public ID. Never expose a cookie or its hash.
    await run(db,'UPDATE sessions SET public_id=lower(hex(randomblob(16))) WHERE player=? AND public_id IS NULL',uid);
    const [links,devices,google,keys,summary]=await Promise.all([
      rows(db,`SELECT provider,label,linked FROM account_links WHERE player=?
        UNION ALL SELECT provider,label,linked FROM google_links WHERE player=? ORDER BY provider`,uid,uid),
      rows(db,`SELECT public_id AS id, device, started, expires, token_hash=? AS current
        FROM sessions WHERE player=? AND expires>? ORDER BY current DESC, started DESC`,token,uid,now),
      googleClient(c.env),
      rows(db,'SELECT id,label,created,used FROM passkeys WHERE player=? ORDER BY created DESC',uid),
      securitySummary(c,uid)
    ]);
    return c.json({...summary,links,keys,hasPassword:c.get('hasPassword'),canModerate:await ownerEligible(db,uid),google:!!google,sessions:devices.map(d=>({...d,current:!!d.current,device:d.device||'Web',
      started:d.started??d.expires-month*1000}))});
  });

  app.post('/security/revoke',async c=>{
    const db=c.env.DB,uid=member(c),token=c.get('token'),{id}=await body(c);
    await rate(db,'revoke/'+uid,30);
    if(id==='others') {
      await revokeSessions(db,c,uid,token);
    } else {
      requireThat(typeof id==='string' && /^[a-f0-9-]{32,36}$/.test(id));
      const target=await first(db,'SELECT token_hash FROM sessions WHERE player=? AND public_id=?',uid,id);
      requireThat(target,404);
      requireThat(target.token_hash!==token);
      await revokeSessions(db,c,uid,token,id);
    }
    signal(c,'account',uid);
    return c.json({success:true});
  });

  app.post('/security/password',async c=>{
    const uid=member(c),{currentPassword,password,username}=await body(c);
    const setup=!c.get('hasPassword');
    requireThat(typeof password==='string'&&password.length>=8&&password.length<=128&&password!==currentPassword);
    const loginKey=setup?await initialLoginKey(c.env.DB,username):null;
    const previous=await passwordProof(c,currentPassword,setup?'setup':'protect');
    await rotate(c,{uid,previous,password,loginKey,remember:c.get('remember')});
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
      stmt(db,`SELECT recipient AS peer FROM duo_invites WHERE sender=?
        UNION SELECT sender FROM duo_invites WHERE recipient=?`,uid,uid),
      stmt(db,'SELECT player FROM seats WHERE room=(SELECT room FROM seats WHERE player=?) AND player<>?',uid,uid),
      guarded('INSERT OR IGNORE INTO image_cleanup(path,due) SELECT path,0 FROM uploads WHERE player=?',uid),
      guarded('DELETE FROM seats WHERE room=(SELECT room FROM seats WHERE player=?)',uid),
      guarded('DELETE FROM notices WHERE target IN (SELECT id FROM posts WHERE author=? UNION ALL SELECT id FROM events WHERE host=?)',uid,uid),
      guarded('DELETE FROM post_search WHERE post IN (SELECT id FROM posts WHERE author=?)',uid),
      guarded('DELETE FROM players WHERE id=?',uid)
    ]);
    requireThat(results.at(-1).meta.changes,409);
    const peers=results[0].results.map(r=>r.peer);
    const opponent=results[1].results[0]?.player;
    if(opponent)signal(c,'match',opponent);
    if(peers.length||opponent)signal(c,'friends',...peers,opponent);
    signal(c,'account',uid);
    await collectImages(c.env);
    forget(c);
    return c.json({success:true});
  });
}
