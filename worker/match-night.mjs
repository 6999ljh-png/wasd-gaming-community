import {body,games,member,rate,requireThat,stmt} from './db.mjs';
import {options} from './duo-selection.mjs';
import {compatible} from './feedback.mjs';
import {visibleTo} from './social.mjs';
import {signal} from './live.mjs';

const hour=3600000,day=24*hour;

// Every visitor sees the same window, even if their device clock or time
// zone is wrong. At 23:00 China time roll over to the next evening.
export function evening(now){
  const midnight=Math.floor((now+8*hour)/day)*day-8*hour;
  const tomorrow=now>=midnight+23*hour;
  const first=midnight+(tomorrow?day:0)+20*hour;
  const weekday=new Date(first+8*hour).getUTCDay();
  const weekend=weekday===0||weekday===6;
  const slots=[first,first+hour,first+2*hour].filter(t=>t+hour>now);
  // On weekdays let people commit to the upcoming Saturday in advance.
  // On the weekend the regular evening slots are the event itself.
  const saturday=first+(6-weekday)*day;
  const weekendSlots=weekend?[]:[saturday,saturday+hour,saturday+2*hour];
  return {now,tomorrow,weekend,slots,weekendSlots};
}

const eligible=column=>`${visibleTo(column)} AND ${compatible('?',column)}
  AND NOT EXISTS(SELECT 1 FROM restrictions WHERE player=${column} AND kind='ban' AND expires>?)`;
async function activity(c){
  const now=Date.now(),schedule=evening(now),uid=c.get('user');
  if(!uid)return c.json({...schedule,waiting:[],bookings:[],mine:null});
  const db=c.env.DB;
  const filters=[uid,uid,uid,uid,now,now];
  const [waiting,totals,personal]=await db.batch([
    stmt(db,`WITH ${options} SELECT q.game,count(*) AS n FROM options q WHERE q.player<>?
      AND q.watch_until IS NULL AND q.heartbeat>? AND ${eligible('q.player')}
      GROUP BY q.game ORDER BY n DESC,q.game`,uid,now-45000,...filters),
    stmt(db,`SELECT n.game,n.starts,count(*) AS n FROM duo_nights n WHERE n.starts>?
      AND ${eligible('n.player')} GROUP BY n.starts,n.game ORDER BY n.starts,n DESC,n.game`,now-hour,...filters),
    stmt(db,'SELECT game,starts FROM duo_nights WHERE player=? AND starts>?',uid,now-hour)
  ]);
  return c.json({...schedule,waiting:waiting.results,bookings:totals.results,mine:personal.results[0]??null});
}

export function mountNights(app){
  app.get('/match/activity',activity);
  app.post('/match/night',async c=>{
    const db=c.env.DB,uid=member(c),{game,starts,cancel=false}=await body(c);
    requireThat(games.includes(game)&&Number.isSafeInteger(starts)&&typeof cancel==='boolean');
    const now=Date.now();
    if(!cancel){
      const {slots,weekendSlots}=evening(now);
      requireThat(slots.includes(starts)||weekendSlots.includes(starts),409);
      await rate(db,'night/'+uid,15);
    }
    const result=await db.batch([
      stmt(db,'DELETE FROM duo_nights WHERE starts<=?',now-hour),
      cancel?stmt(db,'DELETE FROM duo_nights WHERE player=? AND starts=? AND game=? RETURNING player',uid,starts,game):
        stmt(db,`INSERT INTO duo_nights(player,game,starts) VALUES(?,?,?)
          ON CONFLICT(player) DO UPDATE SET game=excluded.game,starts=excluded.starts RETURNING player`,uid,game,starts)
    ]);
    requireThat(result[1].results.length,409);
    signal(c,'party',uid);
    return activity(c);
  });
}
