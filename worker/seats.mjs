import { games, requireThat, stmt } from './db.mjs';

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

// Public requests and private invitations share one set of seats. Expire both
// sides together, with tombstones for retries of a lost public-queue response.
const expired=`WITH dead AS MATERIALIZED (
    SELECT player,room FROM seats WHERE (watch_until IS NULL AND heartbeat<=?) OR deadline<=? OR watch_until<=?
  ) SELECT player FROM dead UNION SELECT player FROM seats
    WHERE room IN (SELECT room FROM dead WHERE room IS NOT NULL)`;

export function clearStale(db,now) {
  return [
    stmt(db,`INSERT OR IGNORE INTO closed_seats(ticket,expires)
      SELECT ticket,? FROM seats WHERE player IN (`+expired+')',now+120000,now-45000,now,now),
    stmt(db,'DELETE FROM seats WHERE player IN ('+expired+')',now-45000,now,now)
  ];
}
