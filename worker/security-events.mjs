import { getCookie, setCookie } from 'hono/cookie';
import { body, hash, hex, id, isId, member, run, stmt } from './db.mjs';
import { signal } from './live.mjs';
import { factorReady } from './factor-proof.mjs';

const day=86400000,browserCookie='__Host-wasd-browser';
const random=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
export function device(ua='') {
  const os=/iPhone/.test(ua)?'iPhone':/iPad/.test(ua)?'iPad':/Android/.test(ua)?'Android':
    /Windows/.test(ua)?'Windows':/Macintosh/.test(ua)?'macOS':/Linux/.test(ua)?'Linux':'';
  const browser=/MicroMessenger/.test(ua)?'WeChat':/Edg[eAiOS]*\//.test(ua)?'Edge':
    /Firefox|FxiOS/.test(ua)?'Firefox':/Chrome|CriOS/.test(ua)?'Chrome':/Safari/.test(ua)?'Safari':'';
  return [os,browser].filter(Boolean).join(' · ') || 'Web';
}

export const event=(c,uid,kind)=>stmt(c.env.DB,`INSERT INTO security_events(id,player,kind,device,created)
  VALUES(?,?,?,?,?)`,id(),uid,kind,device(c.req.header('user-agent')),Date.now());

// An opaque first-party marker only affects notifications. It never proves
// ownership, skips a challenge, or stores an address or raw user agent.
export async function recordLogin(c,uid,{signup,reset,changed,backup,remember}) {
  const db=c.env.DB,now=Date.now(),prior=getCookie(c,browserCookie);
  const raw=/^[a-f0-9]{64}$/.test(prior||'')?prior:random();
  const digest=await hash('wasd:browser:'+uid+':'+raw);
  const commands=[
    stmt(db,'DELETE FROM known_browsers WHERE seen<?',now-90*day),
    stmt(db,'DELETE FROM security_events WHERE created<?',now-30*day)
  ];
  if(!signup&&!changed) commands.push(stmt(db,`INSERT INTO security_events(id,player,kind,device,created)
    SELECT ?,?,'browser',?,? WHERE NOT EXISTS(SELECT 1 FROM known_browsers WHERE player=? AND digest=?)`,
    id(),uid,device(c.req.header('user-agent')),now,uid,digest));
  commands.push(stmt(db,`INSERT INTO known_browsers(player,digest,seen) VALUES(?,?,?)
    ON CONFLICT(player,digest) DO UPDATE SET seen=excluded.seen`,uid,digest,now));
  if(reset||changed) commands.push(event(c,uid,reset?'reset':'password'));
  if(backup)commands.push(event(c,uid,'recovery'));
  return {digest,commands,rememberBrowser:()=>setCookie(c,browserCookie,raw,{path:'/',httpOnly:true,secure:true,
    sameSite:'Lax',...(remember?{maxAge:90*86400}:{})})};
}

export async function securitySummary(c,uid) {
  const db=c.env.DB;
  const [info,alerts]=await db.batch([
    stmt(db,`SELECT enabled,(SELECT count(*) FROM recovery_codes r WHERE r.version=f.version) AS remaining
      FROM factors f WHERE player=?`,uid),
    stmt(db,`SELECT id,kind,device,created,acknowledged FROM security_events WHERE player=? AND created>?
      ORDER BY acknowledged,created DESC LIMIT 20`,uid,Date.now()-30*day)
  ]);
  return {factor:{available:factorReady(c.env),enabled:0,remaining:0,...info.results[0]},alerts:alerts.results};
}

export async function acknowledge(c) {
  const uid=member(c),input=await body(c);
  const ids=(Array.isArray(input.ids)?input.ids:[]).slice(0,20).filter(isId);
  await run(c.env.DB,`UPDATE security_events SET acknowledged=1
    WHERE player=? AND id IN (SELECT value FROM json_each(?))`,uid,JSON.stringify(ids));
  signal(c,'account',uid);
  return c.json({success:true});
}
