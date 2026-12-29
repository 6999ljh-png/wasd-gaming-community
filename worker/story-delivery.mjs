import {first,rows,stmt} from './db.mjs';
import {eligible,privateKey} from './story-access.mjs';
import {prepareStoryPush,storyWindow} from './story-push.mjs';

export const gather=15000,spacing=900000;
const maxAge=3600000,leaseTime=60000;
// Eight independent alarm lanes share D1 with both release slots. A lane
// only wakes up for a publish to an opted-in device, not on a timer.
const lane=bucket=>'story-push:v1:'+bucket;
const validBucket=bucket=>Number.isInteger(bucket)&&bucket>=0&&bucket<8;
const enabled=`coalesce(pref.mode,'normal') NOT IN ('quiet','hidden')
  AND (coalesce(opt.alerts,'all')='all' OR (opt.alerts='stars' AND pref.mode='star'))`;

export async function enqueueStory(env,author,story,now=Date.now()){
  const personal=privateKey(story);
  const {results}=await stmt(env.DB,`WITH peers(peer,since) AS (
      SELECT b,created FROM friends WHERE a=?
      UNION ALL SELECT a,created FROM friends WHERE b=?
    ) INSERT OR IGNORE INTO story_push_jobs(device,story,bucket,created,due)
      SELECT d.id,t.id,d.bucket,t.created,?
      FROM ${personal?'private_stories':'posts'} t JOIN peers f ON f.since<=t.created
      JOIN story_push_devices d ON d.player=f.peer AND d.added<=t.created
      JOIN sessions s ON s.token_hash=d.session AND s.player=d.player
      LEFT JOIN story_options opt ON opt.player=d.player
      LEFT JOIN story_contacts pref ON pref.player=d.player AND pref.peer=t.author
      WHERE t.id=? AND t.author=? AND s.expires>? AND ${enabled}
        AND NOT EXISTS(SELECT 1 FROM story_contacts x WHERE x.player=t.author AND x.peer=d.player AND x.limited=1)
        AND ${personal?`t.withdrawn=0 AND EXISTS(SELECT 1 FROM story_grants g
          WHERE g.story=t.id AND g.viewer=d.player AND g.seen=0)`:
          'NOT EXISTS(SELECT 1 FROM story_reads r WHERE r.viewer=d.player AND r.post=t.id)'}
      RETURNING bucket`,author,author,now+gather,story,author,now).all();
  const lanes=new Set(results.map(row=>row.bucket));
  await Promise.all([...lanes].map(async bucket=>{
    // A transient RPC failure after a committed insert can be retried safely.
    const schedule=()=>env.SIGNALS.getByName(lane(bucket)).scheduleStories(bucket,now+gather);
    try{await schedule();}catch{await schedule();}
  }));
}

// Publication and in-app updates must work even when a push provider is down.
// Edits, deletions, idempotent retries and self-only posts never call this.
export function announceStory(c,uid,story){
  if(!c.env.SIGNALS)return;
  c.executionCtx.waitUntil(enqueueStory(c.env,uid,story).catch(()=>{
    console.warn(JSON.stringify({event:'story_push_queue_unavailable'}));
  }));
}

export async function scheduleStories(ctx,env,bucket,at){
  if(!validBucket(bucket)||!Number.isSafeInteger(at)||!ctx.id.equals(env.SIGNALS.idFromName(lane(bucket))))return;
  const current=await ctx.storage.getAlarm();
  if(current===null||current>at){
    const save=ctx.storage.put('storyBucket',bucket);
    await Promise.all([save,ctx.storage.setAlarm(at)]);
  }
}

// Use the same relation as the viewer. Deletions, read receipts, blocks,
// changed alert policy, expired sessions and withdrawn grants apply even
// after an alarm was armed. No post body ever enters this query.
async function pending(db,d,now){
  return rows(db,eligible+`, tray AS (
    SELECT * FROM available ORDER BY created DESC,id DESC LIMIT 240
  ) SELECT j.created,s.expires
    FROM story_push_jobs j JOIN tray a ON a.id=j.story
    JOIN story_push_devices d ON d.id=j.device AND d.player=a.uid
    JOIN sessions s ON s.token_hash=d.session AND s.player=d.player
    LEFT JOIN story_options opt ON opt.player=d.player
    LEFT JOIN story_contacts pref ON pref.player=d.player AND pref.peer=a.author
    WHERE j.device=? AND j.rowid<=? AND j.created>? AND s.expires>? AND d.lease=? AND d.revision=?
      AND a.author<>a.uid AND a.opened=0 AND ${enabled}
      AND NOT EXISTS(SELECT 1 FROM restrictions b WHERE b.player=a.uid AND b.kind='ban' AND b.expires>?)
      AND NOT EXISTS(SELECT 1 FROM story_reads r WHERE r.viewer=a.uid AND r.post=a.id)
    ORDER BY j.created DESC LIMIT 240`,d.player,now,d.id,d.through,now-maxAge,now,d.lease,d.revision,now);
}

function retryAt(now,attempt,delay){
  const seconds=delay&&/^\d+$/.test(delay)?Number(delay):0;
  const until=seconds?now+seconds*1000:Date.parse(delay||'')||0;
  return Math.min(now+maxAge,Math.max(now+(attempt?120000:30000),until));
}

// Claim across slots before network I/O. A monotonically bounded selection
// protects any new story arriving while a delivery is in flight.
async function deliver(env,device,now){
  const db=env.DB;
  const d=await first(db,`UPDATE story_push_devices SET lease=? WHERE id=? AND lease<=? AND next_send<=?
    AND EXISTS(SELECT 1 FROM story_push_jobs j WHERE j.device=? AND j.due<=?)
    RETURNING id,player,locale,zone,quiet_start,quiet_end,sealed,lease,retry,revision,
      (SELECT max(rowid) FROM story_push_jobs j WHERE j.device=?) AS through`,
    now+leaseTime,device,now,now,device,now,device);
  if(!d)return;
  let outcome='skipped',retry=0,next=0;
  try{
    const {quiet,ttl}=storyWindow(d);
    if(!quiet(now)){
      const send=await prepareStoryPush(env,d);
      const at=Date.now();
      const work=await pending(db,d,at);
      const latest=work.find(item=>!quiet(item.created));
      const ready=Date.now();
      const seconds=latest?Math.min(ttl(ready),Math.floor((Math.min(latest.expires,latest.created+maxAge)-ready)/1000)):0;
      if(ready<d.lease&&seconds>0){
        const result=await send(seconds);
        if(result.status>=200&&result.status<300){
          outcome='accepted';next=at+spacing;
        }else if([404,410].includes(result.status)){
          outcome='retired';
        }else{
          outcome='failed';
          if(d.retry<2&&(result.status===429||result.status>=500)){
            retry=d.retry+1;next=retryAt(at,d.retry,result.delay);
          }else next=at+spacing;
        }
      }
    }
  }catch{
    outcome='failed';
    if(d.retry<2){retry=d.retry+1;next=retryAt(Date.now(),d.retry);}
    else next=Date.now()+spacing;
  }
  const hour=Math.floor(now/3600000);
  // A permanently invalid capability is discarded, including queued work.
  // Counts refer to provider responses, not to a user's screen or reading.
  await db.batch([
    ...(!retry?[stmt(db,`DELETE FROM story_push_jobs WHERE device=? AND rowid<=?
      AND EXISTS(SELECT 1 FROM story_push_devices WHERE id=? AND lease=?)`,device,d.through,device,d.lease)]:[]),
    outcome==='retired'?stmt(db,'DELETE FROM story_push_devices WHERE id=? AND lease=?',device,d.lease):
      stmt(db,'UPDATE story_push_devices SET lease=0,next_send=?,retry=? WHERE id=? AND lease=?',
        next,retry,device,d.lease),
    stmt(db,`INSERT INTO story_push_counts(hour,${outcome}) VALUES(?,1)
      ON CONFLICT(hour) DO UPDATE SET ${outcome}=${outcome}+1`,hour)
  ]);
}

const wake=`SELECT min(max(j.due,d.next_send,d.lease)) AS at FROM story_push_jobs j
  JOIN story_push_devices d ON d.id=j.device WHERE j.bucket=?`;
export async function drainStories(env,bucket){
  const db=env.DB,now=Date.now();
  const [_,work]=await db.batch([
    stmt(db,'DELETE FROM story_push_counts WHERE hour<?',Math.floor(now/3600000)-167),
    stmt(db,`SELECT DISTINCT j.device FROM story_push_jobs j JOIN story_push_devices d ON d.id=j.device
      WHERE j.bucket=? AND j.due<=? AND d.next_send<=? AND d.lease<=?
      ORDER BY j.due LIMIT 5`,bucket,now,now,now)
  ]);
  await Promise.all(work.results.map(row=>deliver(env,row.device,now)));
  const {at}=await first(db,wake,bucket);
  return at===null?null:Math.max(Date.now()+1000,at);
}
export async function alarmStories(ctx,env){
  const bucket=await ctx.storage.get('storyBucket');
  if(!validBucket(bucket))return;
  const at=await drainStories(env,bucket);
  if(at!==null)await scheduleStories(ctx,env,bucket,at);
}
