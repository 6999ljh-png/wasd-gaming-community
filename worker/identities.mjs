import { hash,stmt } from './db.mjs';

// Original D1 tables constrain providers to email and Steam. Only fixed local
// names may be interpolated in SQL. Never use a request field as a table name.
export const linkTable=provider=>provider==='google'?'google_links':'account_links';
export const ticketTable=provider=>provider==='google'?'google_proofs':'auth_tickets';

export async function clearTicket(db,raw) {
  const proof=await hash(raw);
  await db.batch([
    stmt(db,'DELETE FROM auth_tickets WHERE proof=?',proof),
    stmt(db,'DELETE FROM google_proofs WHERE proof=? AND subject IS NOT NULL',proof)
  ]);
}
