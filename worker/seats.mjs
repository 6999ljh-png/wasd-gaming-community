import { games, requireThat, stmt } from './db.mjs';
import { recentWindow } from './recent.mjs';

export const regions=['any','cn','asia','na','eu','oce'];
export function validateDuo({game,mode,mic,region='any'}) {
  requireThat(games.includes(game)&&['casual','competitive'].includes(mode)&&typeof mic==='boolean'&&regions.includes(region));
}

export function validateSearch(input) {
  validateDuo(input);
  const {skill=0,sameMic=false,style='any',language='any'}=input;
  requireThat(['any','relaxed','focus','learn','guide'].includes(style)&&['any','zh','en','ja','ko'].includes(language));
  requireThat(Number.isInteger(skill)&&skill>=0&&skill<=4&&typeof sameMic==='boolean');
}

// Both the active room and the final receipt must respect this round's
// consent. An older entry for the same player is not sufficient.
export const recordedPair=`CASE WHEN s.ready=1 AND o.ready=1 AND s.keep_recent=1 AND o.keep_recent=1 THEN EXISTS(
    SELECT 1 FROM recent_teammates r WHERE r.player=s.player AND r.peer=o.player
      AND r.paired_at>=s.joined AND r.paired_at>?
  ) ELSE 0 END`;

// Capture the final state in the same batch that removes the two seats.
// The browser can miss the last ready notification before the room closes.
export function closeSeats(db,now,selector,...args){
  return stmt(db,`INSERT OR IGNORE INTO closed_seats(ticket,expires,completed_for,remembered)
    SELECT s.ticket,?,CASE WHEN s.ready=1 AND o.ready=1 THEN s.player END,${recordedPair}
    FROM (SELECT * FROM seats WHERE ${selector}) s
    LEFT JOIN seats o ON o.room=s.room AND o.player<>s.player`,now+120000,now-recentWindow,...args);
}

// Public requests and private invitations share one set of seats. Expire both
// sides together, with tombstones for retries of a lost public-queue response.
const expired=`WITH dead AS MATERIALIZED (
    SELECT player,room FROM seats WHERE (watch_until IS NULL AND heartbeat<=?) OR deadline<=? OR watch_until<=?
  ) SELECT player FROM dead UNION SELECT player FROM seats
    WHERE room IN (SELECT room FROM dead WHERE room IS NOT NULL)`;

export function clearStale(db,now) {
  return [
    closeSeats(db,now,'player IN ('+expired+')',now-45000,now,now),
    stmt(db,'DELETE FROM seats WHERE player IN ('+expired+')',now-45000,now,now)
  ];
}
