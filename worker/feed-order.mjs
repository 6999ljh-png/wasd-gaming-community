import {gameKey} from './game-key.mjs';
import {interestProfile} from './feed-interest.mjs';

// The first page fixes a cutoff. A game you discover while scrolling starts
// affecting your next visit, not subsequent pages of the same list.
export async function feedOrder(db,uid,at,where,bindings,engagement,pin,plain){
  const profile=uid?await interestProfile(db,uid,at):null;
  const personalized=!!profile?.state.enabled;
  const followed=personalized?'EXISTS(SELECT 1 FROM follows WHERE player=? AND author=t.author)':'0';
  // Give the newest post from each recent friend an early slot in the
  // unfiltered feed. The frozen cutoff also applies when paging back.
  const priority=personalized&&plain;
  const friend=priority?`(t.created>=? AND EXISTS(SELECT 1 FROM friends f WHERE
    (f.a=? AND f.b=t.author) OR (f.b=? AND f.a=t.author)))`:'0';
  const hidden=uid?'AND NOT EXISTS(SELECT 1 FROM feed_hidden WHERE player=? AND post=t.id)':'';
  // Window penalties are capped. They make room for new authors and other
  // games without imposing quotas on a small or heavily filtered community.
  const sql=`interests AS MATERIALIZED (
    SELECT json_extract(value,'$.game') AS game,json_extract(value,'$.points') AS points,
      json_extract(value,'$.reason') AS reason FROM json_each(?)
  ), candidates AS MATERIALIZED (
    SELECT t.id AS key,t.author,t.created AS stamp,${gameKey('t.game')} AS game_id,
      t.featured,${pin?'(t.pinned_until>?)':'0'} AS pin,${followed} AS following,${friend} AS friend,
      min(12,${engagement}) AS activity,
      CASE t.category WHEN 'text' THEN 'discussion' WHEN 'video' THEN 'highlight' ELSE t.category END AS topic
    FROM posts t WHERE ${where} AND t.created<=? ${hidden}
  ), suggestion AS MATERIALIZED (
    SELECT c.*,coalesce(i.points,0) AS boost,i.reason,
      (i.points<0 OR topic IN (SELECT value FROM json_each(?))) AS reduced,
      row_number() OVER (PARTITION BY c.author ORDER BY stamp DESC,key DESC) AS from_author,
      row_number() OVER (PARTITION BY c.game_id ORDER BY stamp DESC,key DESC) AS from_game
    FROM candidates c LEFT JOIN interests i ON c.game_id=i.game
  ), ranked AS (
    SELECT key,stamp,max(0,pin*4000000000000+stamp+
      CASE WHEN friend AND from_author=1 AND NOT coalesce(reduced,0) THEN 1000000000000 ELSE 0 END+3600000*(
      CASE WHEN reduced THEN -144 ELSE
        min(88,boost+36*following)+activity+featured*6
        -min(24,8*(from_author-1))
        -CASE WHEN game_id='' THEN 0 ELSE min(72,18*max(0,from_game-2)) END
      END)) AS score,
      CASE WHEN pin THEN 'pinned' WHEN reduced THEN 'less'
        WHEN following AND boost<36 THEN 'following' WHEN boost>0 THEN reason
        WHEN friend AND from_author=1 THEN 'friend' WHEN featured THEN 'featured' WHEN activity>0 THEN 'popular' ELSE 'fresh' END AS reason
    FROM suggestion
  )`;
  return {sql,args:[JSON.stringify(profile?.scores||[]),...(pin?[at]:[]),...(personalized?[uid]:[]),
    ...(priority?[at-72*3600000,uid,uid]:[]),...bindings,at,...(uid?[uid]:[]),JSON.stringify(profile?.less||[])]};
}
