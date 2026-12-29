import {games,requireThat,rows,stmt} from './db.mjs';
import {compatible} from './feedback.mjs';
import {seatRank,rankFit,rankDistance} from './duo-ranks.mjs';
import {duoFit} from './game-rules.mjs';
import {visibleTo} from './social.mjs';

// Alternatives share the visible mode, server and voice constraints. Each
// game gets its own rank snapshot. Primary-game rules never cross titles.
export async function gameChoices(db,uid,{game,mode,sameRank,extraGames=[]}){
  requireThat(Array.isArray(extraGames)&&extraGames.length<games.length&&
    extraGames.every(g=>games.includes(g)&&g!==game)&&new Set(extraGames).size===extraGames.length);
  if(!extraGames.length)return '[]';
  const saved=mode==='competitive'?await rows(db,'SELECT game,rank FROM duo_ranks WHERE player=?',uid):[];
  const choices=[];
  for(const other of extraGames){
    const rank=saved.find(row=>row.game===other)?.rank||'';
    const {tier}=await seatRank(db,uid,{game:other,mode,sameRank,rank});
    choices.push({game:other,tier});
  }
  return JSON.stringify(choices);
}

// Project all games inside the same transaction. There is still only one
// physical seat per player, and no second queue or cross-room cleanup race.
export const options=`options AS NOT MATERIALIZED (
  SELECT player,ticket,game,mode,joined,heartbeat,region,mic,same_mic,style,language,skill,
    tier,same_rank,rules,sample,watch_until,watch_from,alert_at,alert_source,0 AS priority
    FROM seats WHERE room IS NULL
  UNION ALL
  SELECT t.player,t.ticket,json_extract(j.value,'$.game'),t.mode,t.joined,t.heartbeat,t.region,t.mic,
    t.same_mic,t.style,t.language,t.skill,json_extract(j.value,'$.tier'),t.same_rank,'{}',
    t.sample,t.watch_until,t.watch_from,t.alert_at,t.alert_source,j.key+1
    FROM seats t JOIN json_each(t.extra_games) j WHERE t.room IS NULL AND t.extra_games<>'[]'
)`;

const speak=`(me.language<>'any' AND s.language=me.language)`;
const style=`((me.style='guide' AND s.style='learn') OR (me.style='learn' AND s.style='guide')
  OR (me.style IN ('focus','relaxed') AND me.style=s.style))`;

function selection(alert){
  // A paused minute cannot widen a rank/skill gap. Use the same effective
  // join time that a successful wake at this instant would persist.
  const since=alert?'(s.joined+me.clock-s.watch_from)':'s.joined';
  return `WITH ${options}, me AS MATERIALIZED (
    SELECT *${alert?',? AS clock':''} FROM options WHERE player=? AND ticket=? AND watch_until IS NULL
  ), candidate AS MATERIALIZED (
    SELECT s.player,s.game,s.tier,me.tier AS mine,coalesce(me.sample,me.ticket) AS source FROM me JOIN options s
      ON s.game=me.game AND s.mode=me.mode AND ${alert?`s.watch_until IS NOT NULL AND
        NOT EXISTS(SELECT 1 FROM seats ping WHERE ping.alert_source=coalesce(me.sample,me.ticket) AND ping.alert_at>?)
        AND (s.alert_source IS NULL OR (s.alert_source<>coalesce(me.sample,me.ticket) AND s.alert_at<=?))`:'s.watch_until IS NULL'}
    WHERE s.player<>me.player AND ${visibleTo('s.player')} AND ${compatible('me.player','s.player')}
      AND ${duoFit('s.rules','me.rules')}
      AND (s.region=me.region OR s.region='any' OR me.region='any')
      AND (s.mic=me.mic OR (s.same_mic=0 AND me.same_mic=0))
      AND (${rankFit.replaceAll('s.joined',since)})
      AND (s.skill=0 OR me.skill=0 OR s.skill=me.skill OR
        (abs(s.skill-me.skill)=1 AND max(${since},me.joined)<=?) OR max(${since},me.joined)<=?)
      AND NOT EXISTS(SELECT 1 FROM restrictions WHERE player=s.player AND kind='ban' AND expires>?)
    ORDER BY CASE WHEN s.joined<=? THEN s.joined END IS NULL, CASE WHEN s.joined<=? THEN s.joined END,
      ${rankDistance},
      CASE WHEN me.skill=0 THEN 0 WHEN s.skill=0 THEN 4 ELSE abs(s.skill-me.skill) END,
      (min(${since},me.joined)>? AND ${speak}) DESC,
      (min(${since},me.joined)>? AND ${style}) DESC,
      (s.region=me.region) DESC,(s.mic=me.mic) DESC,
      (min(${since},me.joined)>? AND ${speak}) DESC,
      me.priority+s.priority,s.joined,s.player LIMIT 1
  )`;
}

const claim=selection(false)+` UPDATE seats SET room=?,deadline=?,listing=NULL,listed_by=NULL,
    game=(SELECT game FROM candidate),
    tier=(SELECT CASE WHEN player=seats.player THEN tier ELSE mine END FROM candidate),
    rules=CASE WHEN game=(SELECT game FROM candidate) THEN rules ELSE '{}' END,
    extra_games='[]'
  WHERE room IS NULL AND watch_until IS NULL AND EXISTS(SELECT 1 FROM candidate)
    AND player IN (SELECT player FROM me UNION ALL SELECT player FROM candidate) RETURNING player`;

// A live search can notify a compatible paused player. It never creates a
// room for an absent person. A second reminder requires a different search.
const alert=selection(true)+` UPDATE seats SET alert_at=?,alert_game=(SELECT game FROM candidate),
  alert_source=(SELECT source FROM candidate) WHERE player=(SELECT player FROM candidate)
  AND watch_until>? AND watch_session IS NOT NULL RETURNING player,ticket,push_box`;
const args=(uid,ticket,now,notify)=>[...(notify?[now]:[]),uid,ticket,...(notify?[now-60000,now-120000]:[]),uid,uid,now,
  now-12000,now-30000,now-12000,now-30000,now,now-60000,now-60000,now-15000,now-15000,now-30000];

export const claimPair=(db,uid,ticket,now,room)=>stmt(db,claim,...args(uid,ticket,now,false),room,now+60000);
export const alertWatcher=(db,uid,ticket,now)=>stmt(db,alert,...args(uid,ticket,now,true),now,now);
