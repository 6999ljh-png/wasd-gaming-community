import assert from 'node:assert/strict';
import { test, after, beforeEach } from 'node:test';
import { alice, bob, chris, createEdge } from './edge.mjs';

const { request, db, kv } = await createEdge();
after(() => db.close());
const ticketA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ticketB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ticketC = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const options = { game: 'lol', mode: 'casual', mic: false };
const join = (user, ticketId, settings) => request(user, '/match/join', { ...options, ticketId, ...settings });
const status = async user => (await request(user, '/match/status')).body;
const leave = (user, ticketId) => request(user, '/match/leave', { ticketId });
async function pair() {
  await join(alice, ticketA);
  const { body } = await join(bob, ticketB, { mic: true });
  assert.equal(body.status, 'found');
  return body.matchId;
}
beforeEach(async () => {
  await db.exec(`DELETE FROM kv_store_b33c7dce WHERE key NOT LIKE 'user:%'`);
  // Close any previous attempts without assuming their storage layout.
  for (const id of [alice, bob, chris]) {
    const state = await status(id);
    if (state.ticketId) await leave(id, state.ticketId);
  }
});

test('only authenticated players may queue, using supported game, mode and mic values', async () => {
  assert.equal((await join(null, ticketA)).status, 401);
  assert.equal((await join('invalid', ticketA)).status, 401);
  for (const invalid of [{ game: 'bad' }, { mode: 'other' }, { mic: 'maybe' }, { ticketId: '' }]) {
    assert.equal((await join(alice, ticketA, invalid)).status, 400);
  }
  assert.equal((await status(alice)).status, 'idle');
});

test('different games and modes stay separate, with one active attempt per player', async () => {
  assert.equal((await join(alice, ticketA)).body.status, 'searching');
  assert.equal((await join(bob, ticketB, { game: 'apex' })).body.status, 'searching');
  assert.equal((await join(chris, ticketC, { mode: 'competitive' })).body.status, 'searching');
  assert.equal((await join(alice, ticketA)).body.status, 'searching');
  assert.equal((await join(alice, crypto.randomUUID(), { game: 'apex' })).status, 409);
  assert.equal((await status(alice)).ticketId, ticketA);
});

test('exactly two players match, each sees the other’s microphone preference and public profile', async () => {
  await Promise.all([join(alice, ticketA), join(bob, ticketB, { mic: true }), join(chris, ticketC)]);
  const states = await Promise.all([alice, bob, chris].map(status));
  assert.equal(states.filter(s => s.status === 'searching').length, 1);
  const paired = states.filter(s => s.status === 'found');
  assert.equal(paired.length, 2);
  assert.equal(paired[0].matchId, paired[1].matchId);
  for (const state of paired) {
    assert.ok(state.ticketId);
    assert.equal(state.opponent.mic, state.opponent.id === bob);
    assert.equal(state.opponent.email, undefined);
    assert.equal(state.opponent.ticketId, undefined);
    assert.equal(state.opponent.ready, false);
    assert.equal(state.ready, false);
    assert.equal(state.game, 'lol');
  }
});

test('refresh restores a room, readiness is bilateral and game tags stay private until both confirm', async () => {
  const matchId = await pair();
  const ready = (user, ticketId, gameTag) => request(user, '/match/ready', { ticketId, matchId, gameTag });
  assert.equal((await ready(chris, ticketC, 'intruder')).status, 409);
  assert.equal((await ready(alice, ticketA, ' Sky#123 ')).status, 200);
  const b = await status(bob);
  assert.equal(b.opponent.ready, true);
  assert.equal(b.ready, false);
  assert.ok(!b.opponent.gameTag);
  assert.equal((await ready(bob, ticketB, 'Fox#42')).status, 200);
  const a = await status(alice);
  assert.equal(a.opponent.gameTag, 'Fox#42');
  assert.equal((await status(bob)).opponent.gameTag, 'Sky#123');
  assert.equal(a.ready, true);
  assert.equal(a.opponent.ready, true);
  assert.equal(a.readyUntil, null);
  assert.equal((await join(alice, ticketA)).body.matchId, matchId);
});

test('room messages are ordered, idempotent, scoped to current membership and attributed by the server', async () => {
  const matchId = await pair();
  const payload = { ticketId: ticketA, matchId, id: crypto.randomUUID(), text: '  走下路？  ', senderId: chris };
  const send = (user, fields) => request(user, '/match/message', { ...payload, ...fields });
  assert.equal((await send(chris, { ticketId: ticketC })).status, 409);
  assert.equal((await send(alice, { matchId: crypto.randomUUID() })).status, 409);
  assert.equal((await send(alice, { text: '  ' })).status, 400);
  assert.equal((await send(alice, { text: 'x'.repeat(501) })).status, 400);
  assert.equal((await send(alice)).status, 200);
  assert.equal((await send(alice)).status, 200);
  assert.equal((await send(bob, { id: crypto.randomUUID(), text: '好', ticketId: ticketB })).status, 200);
  const log = (await status(bob)).messages;
  assert.deepEqual(log.map(m => [m.senderId, m.text]), [[alice, '走下路？'], [bob, '好']]);
  assert.deepEqual((await status(alice)).messages, log);
  assert.equal((await status(chris)).messages, undefined);
});

test('leave tears down the whole room and a delayed cancellation cannot drop a later queue', async () => {
  const matchId = await pair();
  await leave(bob, ticketB);
  assert.equal((await status(alice)).status, 'idle');
  assert.equal((await status(bob)).status, 'idle');
  const next = crypto.randomUUID();
  await join(alice, next);
  await leave(alice, ticketA);
  assert.equal((await status(alice)).ticketId, next);
  assert.notEqual((await join(chris, ticketC)).body.matchId, matchId);
  assert.equal((await request(alice, '/match/ready', { ticketId: ticketA, matchId })).status, 409);
});

test('a player cannot add themselves or a missing user as a friend', async () => {
  assert.equal((await request(alice, '/friends/add', { friendId: alice })).status, 400);
  assert.equal((await request(alice, '/friends/add', { friendId: crypto.randomUUID() })).status, 404);
  assert.equal((await request(alice, '/friends/add', { friendId: '  ' })).status, 400);
  assert.deepEqual((await request(alice, '/friends')).body.friends, []);
});

test('friendship is reciprocal, idempotent and reflects last activity rather than a fixed online flag', async () => {
  await request(alice, '/friends/add', { friendId: ' ' + bob + ' ' });
  const friends = async id => (await request(id, '/friends')).body.friends;
  assert.equal((await friends(alice))[0]?.id, bob);
  await request(alice, '/friends/add', { friendId: bob });
  assert.equal((await friends(alice)).length, 1);
  assert.equal((await friends(bob))[0].id, alice);
  assert.equal((await friends(alice))[0].status, 'offline');
  await request(bob, '/users/status', {});
  assert.equal((await friends(alice))[0].status, 'online');
  await request(bob, '/friends/' + alice, undefined, 'DELETE');
  assert.deepEqual(await friends(alice), []);
  assert.deepEqual(await friends(bob), []);
});

test('new, OAuth and older accounts all get usable profile stats and game preferences', async () => {
  const profile = await kv.get('user:' + chris);
  try {
    await kv.set('user:' + chris, { id: chris, posts: 2, name: 'Nova' });
    const legacy = (await request(chris, '/auth/user')).body.user;
    assert.equal(legacy.stats?.postsCount, 2);
    await kv.del('user:' + chris);
    const account = (await request(chris, '/auth/user')).body.user;
    assert.equal(account.name, 'Nova');
    assert.equal(account.stats.gamesCount, 0);
    assert.equal(account.experience, 0);
    const prefs = '/users/' + chris + '/game-preferences';
    assert.equal((await request(bob, prefs, { gameId: 'lol' })).status, 403);
    for (const gameId of ['lol', 'lol', 'overwatch']) await request(chris, prefs, { gameId });
    assert.deepEqual((await request(chris, '/auth/user')).body.user.gamePreferences, ['lol', 'overwatch']);
    assert.equal((await request(chris, '/users/' + chris, undefined)).body.user.email, undefined);
  } finally {
    await kv.set('user:' + chris, profile);
  }
});

test('ready and chat changes wake the other player without putting private data in the change feed', async () => {
  const matchId = await pair();
  const notifications = async () => {
    if (!(await db.query("select to_regclass('wasd_signals') as feed")).rows[0].feed) return;
    const result = await db.query('select * from wasd_signals where user_id = $1', [bob]);
    return result.rows[0];
  };
  await request(alice, '/match/ready', { ticketId: ticketA, matchId, gameTag: 'never in an event' });
  const first = await notifications();
  assert.equal(first?.type, 'match');
  await request(alice, '/match/message', { ticketId: ticketA, matchId, id: crypto.randomUUID(), text: 'private' });
  const next = await notifications();
  assert.notEqual(next.version, first.version);
  assert.deepEqual(Object.keys(next).sort(), ['type', 'user_id', 'version']);
});

test('unresponsive players and rooms past the ready deadline stop matching', async () => {
  await join(alice, ticketA);
  await db.exec("UPDATE wasd_duos SET heartbeat_until[1] = now() - interval '1 second'");
  assert.equal((await join(bob, ticketB)).body.status, 'searching');
  assert.equal((await status(alice)).status, 'idle');
  assert.equal((await join(chris, ticketC)).body.status, 'found');
  await db.exec("UPDATE wasd_duos SET ready_until = now() - interval '1 second'");
  assert.equal((await status(chris)).status, 'idle');
  assert.equal((await status(bob)).status, 'idle');
});

test('only the server can read rooms or act for a player, and realtime rows are self-only', async () => {
  await pair();
  await request(bob, '/match/ready', { matchId: (await status(bob)).matchId, ticketId: ticketB });
  await request(alice, '/match/ready', { matchId: (await status(alice)).matchId, ticketId: ticketA });
  await db.exec(`SET ROLE authenticated; SET request.jwt.claim.sub = '${bob}'`);
  try {
    await assert.rejects(db.query('select * from kv_store_b33c7dce'), /permission denied/);
    await assert.rejects(db.query('select * from wasd_duos'), /permission denied/);
    await assert.rejects(db.query("select wasd_duo('status', $1, '{}')", [alice]), /permission denied/);
    assert.deepEqual((await db.query('select user_id from wasd_signals')).rows, [{ user_id: bob }]);
  } finally {
    await db.exec('RESET ROLE');
  }
});

test('friends can keep chatting after leaving the room without leaking or duplicating private messages', async () => {
  const id = crypto.randomUUID();
  const send = (recipientId, content) => request(alice, '/messages/send', { recipientId, content, id });
  assert.equal((await send(bob, 'hi')).status, 403);
  await request(alice, '/friends/add', { friendId: bob });
  assert.equal((await send(bob, '  ')).status, 400);
  const first = await send(bob, '  想再来一局吗？  ');
  assert.equal(first.status, 200);
  assert.equal(first.body.message.id, (await send(bob, '想再来一局吗？')).body.message.id);
  const unread = async () => (await request(bob, '/messages/conversations')).body.conversations[0].unreadCount;
  assert.equal(await unread(), 1);
  const inbox = await request(bob, '/messages/' + alice);
  assert.equal(await unread(), 0);
  assert.deepEqual(inbox.body.messages.map(m => m.content), ['想再来一局吗？']);
  assert.equal((await request(chris, '/messages/' + alice)).body.messages.length, 0);
  assert.equal((await db.query('select type from wasd_signals where user_id = $1', [bob])).rows[0]?.type, 'message');
  await request(bob, '/friends/' + alice, undefined, 'DELETE');
  assert.equal((await send(bob, 'hi again')).status, 403);
});

test('profile edits preserve selected games and reject invalid preference data', async () => {
  const edit = gamePreferences => request(bob, '/users/' + bob + '/profile', { gamePreferences }, 'PUT');
  assert.equal((await edit(['invalid'])).status, 400);
  assert.equal((await edit('lol')).status, 400);
  assert.equal((await edit(['valorant', 'lol'])).status, 200);
  assert.deepEqual((await request(bob, '/auth/user')).body.user.gamePreferences, ['valorant', 'lol']);
  const publicPlayers = (await request(alice, '/leaderboard')).body.leaderboard;
  assert.equal(publicPlayers.find(p => p.id === bob).email, undefined);
});

test('only existing posts accept reactions, simultaneous votes are retained and deletion clears them', async () => {
  const { body: { post } } = await request(bob, '/posts', { title: '组队', content: '周末开黑', type: 'discussion' });
  const path = '/posts/' + post.id + '/reactions';
  const fire = user => request(user, path, { emoji: '🔥' });
  assert.equal((await fire(null)).status, 401);
  assert.equal((await request(alice, path, { emoji: 'other' })).status, 400);
  await Promise.all([fire(alice), fire(chris)]);
  const response = await request(null, path);
  assert.equal(response.body.reactions['🔥'].count, 2);
  assert.deepEqual(response.body.reactions['🔥'].users.sort(), [alice, chris]);
  assert.equal((await fire(chris)).body.userReacted, false);
  assert.equal((await request(bob, '/posts/' + post.id, undefined, 'DELETE')).status, 200);
  assert.deepEqual((await request(null, path)).body.reactions, {});
  assert.equal((await fire(alice)).status, 404);
});
