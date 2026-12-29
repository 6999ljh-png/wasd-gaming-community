import {newsLayouts} from './community-metrics.mjs';
import {requireThat,stmt} from './db.mjs';

const day=86400000;

// One sample per accepted random-search ticket. Claims via the public
// board count for the original searcher only. Direct guests, private rooms,
// rejected and retried joins cannot inflate the denominator.
export function sampleStart(db,key,now,community=false,news,newsGame){
  const layout=community&&newsLayouts.includes(news)&&typeof newsGame==='string'?news:'';
  return [
    stmt(db,`INSERT OR IGNORE INTO duo_samples(sample,game,multi,started,community,news)
      SELECT sample,game,multi,joined,enabled,CASE WHEN enabled AND NOT multi AND game=? THEN ? ELSE '' END
        FROM (SELECT sample,game,extra_games<>'[]' AS multi,joined,? AND NOT EXISTS(SELECT 1 FROM feed_settings f
          WHERE f.player=seats.player AND f.enabled=0) AS enabled FROM seats WHERE sample=?)`,
      layout?newsGame:'',layout,+community,key),
    stmt(db,'DELETE FROM duo_samples WHERE rowid IN (SELECT rowid FROM duo_samples WHERE started<? LIMIT 200)',now-7*day)
  ];
}
export function sampleMatched(db,room,now){
  return stmt(db,`UPDATE duo_samples AS d SET matched=?,
      waited=(SELECT max(0,?-s.joined) FROM seats s WHERE s.sample=d.sample)
    WHERE sample IN (SELECT sample FROM seats WHERE room=?) AND matched IS NULL`,now,now,room);
}
export function sampleReady(db,room,now){
  return stmt(db,`UPDATE duo_samples SET confirmed=?
    WHERE sample IN (SELECT sample FROM seats WHERE room=? AND ready=1 AND deadline IS NULL)
      AND matched IS NOT NULL AND confirmed IS NULL`,now,room);
}

const totals=`count(*) AS attempts,count(matched) AS matched,count(confirmed) AS ready,
  coalesce(sum(multi),0) AS multi,coalesce(sum(watched),0) AS watches,
  round(avg(waited)) AS waitMs,coalesce(sum(exited),0) AS exits`;
export async function metrics(c){
  const days=c.req.query('days')||'7';
  requireThat(['1','7'].includes(days));
  const now=Date.now(),db=c.env.DB;
  const query=suffix=>stmt(db,`WITH sample_set AS (
    SELECT d.*,d.matched IS NULL AND NOT EXISTS (
      SELECT 1 FROM seats s WHERE s.sample=d.sample AND
      (s.watch_until>? OR (s.watch_until IS NULL AND s.heartbeat>?))) AS exited
    FROM duo_samples d WHERE d.started>=?
  ) SELECT ${totals}${suffix}`,now,now-45000,now-Number(days)*day);
  const [summary,byGame,live]=await db.batch([
    query(' FROM sample_set'),
    query(',game FROM sample_set GROUP BY game ORDER BY attempts DESC,game'),
    stmt(db,`SELECT count(*) AS watching FROM seats WHERE watch_until>?`,now)
  ]);
  return c.json({days:+days,now,watching:live.results[0].watching,summary:summary.results[0],games:byGame.results});
}
