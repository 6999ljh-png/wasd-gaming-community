import { games, requireThat, stmt } from './db.mjs';

const regions=['any','cn','asia','na','eu','oce'];
export function validateDuo({game,mode,mic,region='any'}) {
  requireThat(games.includes(game)&&['casual','competitive'].includes(mode)&&typeof mic==='boolean'&&regions.includes(region));
}

// Public requests and private invitations share one set of seats. Expire both
// sides together, with tombstones for retries of a lost public-queue response.
const expired=`WITH dead AS MATERIALIZED (
    SELECT player,room FROM seats WHERE heartbeat<=? OR deadline<=?
  ) SELECT player FROM dead UNION SELECT player FROM seats
    WHERE room IN (SELECT room FROM dead WHERE room IS NOT NULL)`;

export function clearStale(db,now) {
  return [
    stmt(db,`INSERT OR IGNORE INTO closed_seats(ticket,expires)
      SELECT ticket,? FROM seats WHERE player IN (`+expired+')',now+120000,now-45000,now),
    stmt(db,'DELETE FROM seats WHERE player IN ('+expired+')',now-45000,now)
  ];
}
