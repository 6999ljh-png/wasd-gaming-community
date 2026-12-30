import {claimNumber} from './wasd-numbers.mjs';
import catalog from '../src/utils/catalog.json' with {type:'json'};
import {selectedTitle} from './progression.mjs';
import { HTTPException } from 'hono/http-exception';

export function requireThat(valid, status = 400) {
  if (!valid) throw new HTTPException(status);
}
export const id = () => crypto.randomUUID();
export const isId = value => typeof value === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
export const iso = time => new Date(time).toISOString();
export const games = catalog.map(g=>g.id);
export const preferences = [...games,'csgo','overwatch'];
export const clean = (value, length, allowEmpty = false) => {
  requireThat(typeof value === 'string' && value.length <= length && (allowEmpty || value.trim()));
  return value.trim();
};
export function member(c) {
  const user = c.get('user');
  requireThat(user, 401);
  return user;
}
export const stmt = (db, sql, ...args) => args.length ? db.prepare(sql).bind(...args) : db.prepare(sql);
export const first = (db, sql, ...args) => stmt(db,sql,...args).first();
export const rows = async (db, sql, ...args) => (await stmt(db,sql,...args).all()).results;
export const run = (db, sql, ...args) => stmt(db,sql,...args).run();
export async function body(c) {
  const obj = await c.req.json().catch(() => null);
  requireThat(obj && typeof obj === 'object' && !Array.isArray(obj));
  return obj;
}
export function bytes(text) { return new TextEncoder().encode(text); }
export function hex(data) {
  return Array.from(new Uint8Array(data),v => v.toString(16).padStart(2,'0')).join('');
}
export async function hash(text) { return hex(await crypto.subtle.digest('SHA-256',bytes(text))); }

export async function rate(db, label, max, duration = 60000) {
  const now = Date.now();
  const key = await hash(label + ':' + Math.floor(now/duration));
  const result = await first(db,`INSERT INTO limits(bucket,attempts,expires) VALUES (?,1,?)
    ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 WHERE attempts<? RETURNING attempts`,
    key, now + duration, max);
  requireThat(result,429);
  return result.attempts;
}

export const profileQuery = `SELECT p.id, n.number AS wasdNumber, p.name, p.avatar, p.bio, p.preferences, p.created,
    g.last_day,g.checkins,g.streak,g.best,g.week_bits,g.reward_day,g.reward_bits,g.completed,g.bonus,g.title,
    (SELECT COUNT(*) FROM posts WHERE author=p.id) AS postsCount,
    (SELECT COUNT(*) FROM library WHERE player=p.id) AS gamesCount,
    (SELECT COUNT(*) FROM comments WHERE author=p.id) AS commentsCount,
    (SELECT COUNT(*) FROM votes v JOIN posts t ON v.post=t.id WHERE t.author=p.id AND v.vote=1 AND v.player<>t.author) AS likesReceived
  FROM players p LEFT JOIN player_progress g ON g.player=p.id LEFT JOIN wasd_numbers n ON n.player=p.id`;
export function profile(row) {
  const {id,name,avatar,bio,preferences,postsCount,gamesCount,commentsCount,likesReceived} = row;
  const score = postsCount*10 + likesReceived*5 + commentsCount*3;
  const experience = score*2 + gamesCount*5+(row.bonus||0);
  return {id,wasdNumber:row.wasdNumber,name,avatar,bio,gamePreferences:JSON.parse(preferences),score,experience,...(selectedTitle(row)&&{title:row.title}),
    level:Math.max(1,Math.floor(Math.sqrt(experience/100))),
    stats:{postsCount,gamesCount,commentsCount,likesReceived}};
}
export async function myProfile(db, uid) {
  const player = await first(db,profileQuery+' WHERE p.id=?',uid);
  requireThat(player,401);
  // A signup started on the previous Worker can finish just after cutover.
  if(!player.wasdNumber) {
    const [,result]=await db.batch([claimNumber(db,uid),stmt(db,'SELECT number FROM wasd_numbers WHERE player=?',uid)]);
    requireThat(result.results.length,401);
    player.wasdNumber=result.results[0].number;
  }
  return profile(player);
}
export function author(row) {
  return {id:row.author,name:row.name,avatar:row.avatar,level:1};
}
export function media(path) {
  return typeof path === 'string' && /^\/media\/[a-f0-9-]{36}\.(png|jpg|gif|webp)$/.test(path);
}
export const clipPath=value=>typeof value==='string'&&/^\/media\/[a-f0-9-]{36}\.mp4$/.test(value);
export const mediaPaths=(images,video)=>clipPath(video)?[...images,video]:images;
export async function ownMedia(db, uid, files,video='') {
  requireThat(Array.isArray(files) && files.length<=9 && files.every(media));
  files=mediaPaths(files,video);
  if (!files.length) return;
  const result = await first(db,`SELECT COUNT(*) AS n FROM uploads u WHERE u.player=? AND u.private_story IS NULL
    AND u.path IN (SELECT value FROM json_each(?))
    AND NOT EXISTS(SELECT 1 FROM draft_images d WHERE d.path=u.path AND d.expires<=?)`,
    uid,JSON.stringify(files),Date.now());
  requireThat(result.n===new Set(files).size,403);
}
