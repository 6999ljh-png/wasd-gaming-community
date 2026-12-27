import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { sampleId } from './sample.mjs';
import { repository } from './postgres.mjs';

const derive = promisify(scrypt);
const hash = value => createHash('sha256').update(value).digest('hex');
const passwordHash = async (input, salt = randomBytes(16).toString('hex')) => {
  const key = await derive(input, salt, 64, { N: 32768, maxmem: 64 * 1024 * 1024 });
  return salt + '.' + key.toString('hex');
};
const verify = async (input, stored) => {
  if (!stored) return false;
  const value = await passwordHash(input, stored.split('.')[0]);
  return timingSafeEqual(Buffer.from(value), Buffer.from(stored));
};

export function accounts(db, sample) {
  const attempts = new Map();
  const cookieName = sample ? 'wasd_sample' : 'wasd';
  function sessionId(req) {
    const cookie = req.headers.cookie?.split(';').map(s => s.trim()).find(s => s.startsWith(cookieName + '='))?.split('=')[1];
    return /^[0-9a-f]{64}$/.test(cookie || '') ? hash(cookie) : '';
  }
  async function find(id) {
    if (!id) return null;
    const { rows } = await db.query(`select a.id,a.email,a.name,a.sample from wasd_sessions s
      join wasd_accounts a on a.id=s.user_id where s.id=$1 and s.expires>now()`, [id]);
    return rows[0] || null;
  }
  async function session(req, res, slot, command, body, respond) {
    const sid = sessionId(req);
    const path = 'Path=/api/' + slot + '/; HttpOnly; SameSite=Lax' +
      (req.headers['x-forwarded-proto'] === 'https' || req.headers.origin?.startsWith('https:') ? '; Secure' : '');
    const info = user => user ? { id: user.id, sample: user.sample } : { id: null };
    if (command === '/session' && req.method === 'GET') return respond(200, info(await find(sid)));
    if (req.method !== 'POST') return respond(405);
    if (command === '/session/logout') {
      if (sid) await db.query('delete from wasd_sessions where id=$1', [sid]);
      res.setHeader('Set-Cookie', cookieName + '=; Max-Age=0; ' + path);
      return respond(200, { success:true });
    }
    let user;
    if (command === '/session/demo' && sample) {
      user = (await db.query('select id,sample from wasd_accounts where sample and id=$1', [sampleId(Number(slot)-1)])).rows[0];
      if (!user) return respond(404);
    } else if (command === '/session/signup' || command === '/session/login') {
      const email = String(body.email || '').trim().toLowerCase();
      const name = String(body.name || '').trim();
      const password = typeof body.password === 'string' ? body.password : '';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
          password.length < 8 || password.length > 128) return respond(400);
      const key = req.socket.remoteAddress;
      const history = (attempts.get(key) || []).filter(time => time > Date.now() - 60000);
      if (history.length >= 16) return respond(429);
      attempts.set(key, [...history, Date.now()]);
      if (command === '/session/signup') {
        if (!name || name.length > 24) return respond(400);
        const encoded = await passwordHash(password);
        user = await db.transaction(async tx => {
          const record = (await tx.query(`insert into wasd_accounts(email,password_hash,name)
            values($1,$2,$3) on conflict(email) do nothing returning id,sample`, [email,encoded,name])).rows[0];
          if (!record) return null;
          await repository(tx).set('user:' + record.id, {
            id:record.id, name, email, avatar:'wasd:' + (parseInt(record.id[0],16) % 9), level:1, experience:0,
            stats:{ gamesCount:0,postsCount:0,likesReceived:0,commentsCount:0 }, bio:'', gamePreferences:[],
            createdAt:new Date().toISOString(),
          });
          return record;
        });
        if (!user) return respond(409);
      } else {
        user = (await db.query('select id,sample,password_hash from wasd_accounts where email=$1 and not sample', [email])).rows[0];
        if (!await verify(password, user?.password_hash)) return respond(401);
      }
    } else return respond(404);
    const token = randomBytes(32).toString('hex');
    await db.transaction(async tx => {
      await tx.query('delete from wasd_sessions where id=$1 or expires<=now()', [sid]);
      await tx.query('insert into wasd_sessions(id,user_id) values ($1,$2)', [hash(token),user.id]);
    });
    res.setHeader('Set-Cookie', cookieName + '=' + token + '; Max-Age=2592000; ' + path);
    return respond(200, info(user));
  }
  return { sessionId, find, session };
}
