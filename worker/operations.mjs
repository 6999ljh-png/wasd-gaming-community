import {communityMetrics} from './community-metrics.mjs';
import {metrics} from './duo-metrics.mjs';
import {clipBudget} from './images.mjs';
import { first, member, rate, requireThat, rows, stmt } from './db.mjs';
import { archive, latestArchive, recheck, vaultReady } from './vault.mjs';
import { factorReady } from './factor-proof.mjs';

const hour=3600000,day=24*hour;
function area(path) {
  if(/^\/api\/1\/(auth|session|security|account)\b/.test(path))return 'account';
  if(/^\/api\/1\/(posts|comments|events|reports|forum)\b/.test(path))return 'community';
  if(/^\/api\/1\/(match|party)\b/.test(path))return 'match';
  if(/^\/api\/1\/(messages|friends|live)\b/.test(path))return 'social';
  if(/^\/(media\/|api\/1\/upload\/)/.test(path))return 'images';
  if(/^\/api\/1\/admin\//.test(path))return 'admin';
  return 'service';
}

// A failed observation must not change an API response. Never persist a
// request URL, query, body, SQL, stack, cookie, address or player identifier.
export async function incident(c) {
  const now=Date.now(),db=c.env?.DB;
  if(!db)return;
  await db.batch([
    stmt(db,`INSERT INTO service_incidents(minute,area,amount,latest) VALUES(?,?,1,?)
      ON CONFLICT(minute,area) DO UPDATE SET amount=amount+1,latest=excluded.latest`,
      Math.floor(now/60000),area(c.req.path),now),
    stmt(db,'DELETE FROM service_incidents WHERE minute<?',Math.floor((now-7*day)/60000))
  ]);
}

async function pulse(c) {
  const now=Date.now();
  const [recent,images]=await Promise.all([
    rows(c.env.DB,`SELECT area,sum(amount) AS hits,max(latest) AS latest FROM service_incidents
      WHERE minute>=? GROUP BY area ORDER BY latest DESC`,Math.floor((now-10*60000)/60000)),
    c.env.IMAGES.get('wasd-readiness').then(()=>true,()=>false)
  ]);
  return c.json({recent,images,database:true,factor:factorReady(c.env),vault:vaultReady(c.env),now});
}

async function overview(c) {
  const now=Date.now(),db=c.env.DB;
  const [stats,problems,backup]=await Promise.all([
    first(db,`SELECT
      (SELECT count(*) FROM players) AS total,
      (SELECT count(*) FROM players WHERE created>?) AS joined,
      (SELECT count(*) FROM players WHERE seen>?) AS active,
      (SELECT count(*) FROM posts WHERE created>?) AS posts,
      (SELECT count(*) FROM comments WHERE created>?) AS comments,
      (SELECT count(*) FROM factors) AS protected,
      (SELECT count(*) FROM posts WHERE poll_until>?) AS activePolls,
      (SELECT count(*) FROM uploads WHERE clip_bytes>0) AS clips,
      (SELECT coalesce(sum(clip_bytes),0) FROM uploads WHERE clip_bytes>0) AS clipBytes,
      ? AS clipBudget,
      (SELECT count(*) FROM seats WHERE room IS NULL AND watch_until IS NULL AND heartbeat>?) AS waiting,
      (SELECT count(DISTINCT room) FROM seats WHERE room IS NOT NULL AND heartbeat>?) AS rooms`,
      now-7*day,now-day,now-7*day,now-7*day,now,clipBudget,now-45000,now-45000),
    rows(db,`SELECT area,sum(amount) AS hits,max(latest) AS latest FROM service_incidents
      WHERE minute>=? GROUP BY area ORDER BY latest DESC`,Math.floor((now-day)/60000)),
    latestArchive(c.env).catch(()=>null)
  ]);
  const summary=backup?{created:backup.created,source:backup.source,size:backup.size,usage:backup.usage,expires:backup.expires}:null;
  return c.json({stats,problems,backup:summary,now});
}

export function mountOperations(app) {
  app.get('/admin/pulse',pulse);
  app.get('/admin/overview',overview);
  app.get('/admin/matching',metrics);
  app.get('/admin/community',communityMetrics);
  app.post('/admin/backup',async c=>{
    requireThat(vaultReady(c.env),503);
    await rate(c.env.DB,'manual-archive/'+member(c),4,hour);
    const release=JSON.parse(c.env.WASD_RELEASE);
    const {created,size,usage}=await archive(c.env,'manual',release.commit);
    return c.json({created,size,usage,expires:created+7*day,source:'manual'});
  });
  app.post('/admin/rehearse',async c=>{
    requireThat(vaultReady(c.env),503);
    await rate(c.env.DB,'verify-archive/'+member(c),6,hour);
    return c.json(await recheck(c.env));
  });
}
