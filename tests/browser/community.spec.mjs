import { test, expect } from '@playwright/test';
import { alice, bob, chris } from '../edge.mjs';
import { gameServer } from './players.mjs';

let game;
test.beforeAll(async () => { game = await gameServer(); });
test.afterAll(async () => { await game.db.close(); });
test.beforeEach(async () => {
  game.errors.length = 0;
  await game.db.exec("TRUNCATE wasd_duos, wasd_signals; DELETE FROM kv_store_b33c7dce WHERE key NOT LIKE 'user:%'");
});
test.afterEach(async () => {
  await game.closePlayers();
  expect(game.errors).toEqual([]);
});

const button = (root, name) => root.getByRole('button', { name, exact: true });
const dialog = page => page.getByRole('dialog');
async function start(page) {
  await button(page, '随机双排').click();
  await button(dialog(page), '开始匹配').click();
}
async function say(page, content) {
  const input = dialog(page).getByPlaceholder('输入消息...');
  await input.fill(content);
  await input.press('Enter');
  await expect(input).toHaveValue('');
}
async function snap(page, name) {
  await page.screenshot({ path: test.info().outputPath(name + '.png'), animations: 'disabled' });
}

test('guest is prompted to sign in when starting a match', async ({ browser }) => {
  const page = await game.open(browser, null);
  let profileReads = 0;
  page.on('request', req => { if (req.url().endsWith('/auth/user')) profileReads++; });
  await button(page, '随机双排').click();
  await expect(dialog(page)).toBeVisible();
  // The existing project uses email sign-in. Emulate only the external GoTrue service.
  await page.route('**/auth/v1/token?*', route => route.fulfill({ json: {
    access_token: alice, refresh_token: 'local', expires_in: 3600, token_type: 'bearer',
    user: { id: alice, email: 'alice@example.test', app_metadata: {}, user_metadata: {} },
  }, headers: { 'Access-Control-Allow-Origin': '*' } }));
  await dialog(page).getByRole('button', { name: /^(Log in|登录)$/ }).click();
  await page.locator('#login-email').fill('alice@example.test');
  await page.locator('#login-password').fill('local-fixture');
  await dialog(page).getByRole('button', { name: /^(Log in|登录)$/ }).click();
  await expect(button(dialog(page), '开始匹配')).toBeVisible();
  expect(profileReads).toBe(1);
});

test('home sidebar validates IDs, adds and removes a friend', async ({ browser }) => {
  const page = await game.open(browser, alice);
  await button(page, '添加好友').last().click();
  const input = dialog(page).getByPlaceholder('输入用户ID...');
  await input.fill(alice);
  await input.press('Enter');
  await expect(dialog(page).getByRole('alert')).toBeVisible();
  await input.fill('  ' + chris + '  ');
  await input.press('Enter');
  await expect(dialog(page)).toBeHidden();
  await expect(page.getByRole('complementary').locator('.friend-widget').getByText('Nova')).toBeVisible();
  await button(page, '好友').click();
  await button(page, '删除好友 Nova').click();
  await expect(page.getByText('暂无好友')).toBeVisible();
});

test('desktop and mobile pair, sync chat, recover on reload, ready, add and continue by DM', async ({ browser }) => {
  const a = await game.open(browser, alice);
  const b = await game.open(browser, bob, { mobile: true });
  await button(a, '随机双排').click();
  await expect(button(dialog(a), '开始匹配')).toBeVisible();
  await snap(a, 'choose');
  await button(dialog(a), '开始匹配').click();
  await expect(dialog(a).getByText('正在寻找队友...')).toBeVisible();
  await snap(a, 'search');
  await start(b);
  await expect(button(dialog(b), '准备')).toBeVisible();
  await expect(button(dialog(a), '准备')).toBeVisible();
  await say(a, '一起走下路？');
  await expect(dialog(b).getByText('一起走下路？')).toBeVisible({ timeout: 1800 });
  await say(b, '好呀，马上来！');
  await expect(dialog(a).getByText('好呀，马上来！')).toBeVisible({ timeout: 1800 });
  await snap(b, 'mobile-lobby');
  await a.reload();
  await expect(dialog(a).getByText('好呀，马上来！')).toBeVisible();
  await dialog(a).getByLabel('游戏 ID（选填）').fill('Sky#123');
  await button(dialog(a), '准备').click();
  await expect(dialog(b).getByText('队友已准备')).toBeVisible();
  await expect(dialog(b).getByText('Sky#123')).toHaveCount(0);
  await dialog(b).getByLabel('游戏 ID（选填）').fill('Fox#42');
  await button(dialog(b), '准备').click();
  await expect(dialog(a).getByText('Fox#42')).toBeVisible();
  await expect(dialog(b).getByText('Sky#123')).toBeVisible();
  await button(dialog(a), '加为好友').click();
  await expect(dialog(a).getByText('已是好友')).toBeVisible();
  await expect(dialog(b).getByText('已是好友')).toBeVisible();
  await snap(a, 'ready');
  await snap(b, 'mobile-ready');
  await button(dialog(a), '退出房间').click();
  await expect(dialog(a)).toBeHidden();
  await expect(dialog(b).getByText('房间已结束，队友已退出或连接超时。')).toBeVisible();
  await b.keyboard.press('Escape');
  await button(a, '好友').click();
  await button(b, '好友').click();
  await button(a, '私信 PixelFox').click();
  await say(a, '明天还来吗？');
  await expect(button(b, '私信 晴空').getByText('1')).toBeVisible();
  await button(b, '私信 晴空').click();
  await expect(dialog(b).getByText('明天还来吗？')).toBeVisible();
  await expect(dialog(b).getByText('一起走下路？')).toHaveCount(0);
  await say(b, '晚上八点见！');
  await expect(dialog(a).getByText('晚上八点见！')).toBeVisible({ timeout: 1800 });
  await snap(a, 'friend-chat');
});

test('cancelling a pending join cannot leave a ghost player, and cancelling again cleans the queue', async ({ browser }) => {
  const a = await game.open(browser, alice);
  let resume;
  const paused = new Promise(resolve => { resume = resolve; });
  let seen;
  const joining = new Promise(resolve => { seen = resolve; });
  await a.route('**/match/join', async route => {
    seen();
    await paused;
    await route.fallback();
  }, { times: 1 });
  await start(a);
  await joining;
  await a.keyboard.press('Escape');
  resume();
  await expect(dialog(a)).toBeHidden();
  await start(a);
  await expect(dialog(a).getByText('正在寻找队友...')).toBeVisible();
  await button(dialog(a), '取消搜索').click();
  await expect(button(dialog(a), '开始匹配')).toBeVisible();
  await expect.poll(async () => (await game.db.query('select * from wasd_duos')).rows).toHaveLength(0);
});

test('a lost send response retains the draft and a retry posts only once', async ({ browser }) => {
  const a = await game.open(browser, alice);
  const b = await game.open(browser, bob);
  await start(a);
  await expect(dialog(a).getByText('正在寻找队友...')).toBeVisible();
  await start(b);
  await expect(button(dialog(a), '准备')).toBeVisible();
  await a.route('**/match/message', async route => {
    const req = route.request();
    const { status } = await game.request(alice, '/match/message', req.postDataJSON());
    if (status !== 200) throw new Error('Message did not reach local server');
    await route.abort();
  }, { times: 1 });
  const input = dialog(a).getByPlaceholder('输入消息...');
  await input.fill('只收到一次');
  await input.press('Enter');
  await expect(dialog(a).getByRole('alert')).toBeVisible();
  await expect(input).toHaveValue('只收到一次');
  await input.press('Enter');
  await expect(input).toHaveValue('');
  await expect(dialog(b).getByText('只收到一次')).toHaveCount(1);
});

test('when websocket events stop, both players still sync and timeouts clear stale rooms', async ({ browser }) => {
  const a = await game.open(browser, alice, { realtime: false });
  const b = await game.open(browser, bob, { realtime: false });
  await start(a);
  await expect(dialog(a).getByText('正在寻找队友...')).toBeVisible();
  await start(b);
  await expect(button(dialog(a), '准备')).toBeVisible({ timeout: 15000 });
  await say(a, '断线测试');
  await expect(dialog(b).getByText('断线测试')).toBeVisible({ timeout: 15000 });
  await game.db.exec("update wasd_duos set ready_until = now() - interval '1 second'");
  await expect(dialog(b).getByText('房间已结束，队友已退出或连接超时。')).toBeVisible({ timeout: 15000 });
});

test('a post from the forum displays real title, content and time while waiting', async ({ browser }) => {
  await game.request(bob, '/posts', { gameName: 'CS2', title: '组队练习', content: '今天练烟雾弹', type: 'discussion' });
  const a = await game.open(browser, alice);
  await start(a);
  await expect(dialog(a).getByText('组队练习')).toBeVisible();
  await expect(dialog(a).getByText('今天练烟雾弹')).toBeVisible();
  await expect(dialog(a)).not.toContainText('NaN');
  await expect(dialog(a)).not.toContainText('/10');
});

test('forum reaction persists on reload, reflects the viewer and can be toggled off', async ({ browser }) => {
  await game.request(bob, '/posts', { gameName: 'CS2', title: '组队练习', content: '今天练烟雾弹', type: 'discussion' });
  const a = await game.open(browser, alice);
  await a.getByText('组队练习').first().click();
  const fire = page => page.getByRole('button').filter({ hasText: '🔥' });
  await fire(a).click();
  await expect(fire(a)).toHaveAttribute('aria-pressed', 'true');
  await expect(fire(a)).toContainText('1');
  await a.reload();
  await a.getByText('组队练习').first().click();
  await expect(fire(a)).toHaveAttribute('aria-pressed', 'true');
  const b = await game.open(browser, bob);
  await b.getByText('组队练习').first().click();
  await expect(fire(b)).toContainText('1');
  await expect(fire(b)).toHaveAttribute('aria-pressed', 'false');
  await fire(a).click();
  await expect(fire(a)).toHaveAttribute('aria-pressed', 'false');
  await expect(fire(a)).not.toContainText('1');
});

test('tablet and phone navigation fit and compact English match options persist', async ({ browser }) => {
  const a = await game.open(browser, alice, { language: 'en' });
  const nav = a.getByRole('navigation');
  const random = button(a, 'Random Duo');
  await expect(random).toBeVisible();
  for (const width of [1024, 800, 768, 390, 320]) {
    await a.setViewportSize({ width, height: 680 });
    await expect.soft.poll(() => nav.evaluate(el => el.scrollWidth - el.clientWidth),
      { message: 'navigation overflow at ' + width, timeout: 1500 }).toBeLessThanOrEqual(1);
    await expect(random).toBeInViewport();
  }
  await random.click();
  await expect(dialog(a)).toBeVisible();
  await dialog(a).getByRole('searchbox').fill('cs2');
  const cs = dialog(a).getByRole('button').filter({ hasText: 'CS2' });
  await cs.click();
  await button(dialog(a), 'Competitive').click();
  await dialog(a).getByRole('switch').click();
  await button(dialog(a), 'Start Matchmaking').click();
  await expect(button(dialog(a), 'Cancel Search')).toBeVisible();
  const state = (await game.request(alice, '/match/status')).body;
  expect([state.game, state.mode, state.mic]).toEqual(['cs2', 'competitive', false]);
  await button(dialog(a), 'Cancel Search').click();
  await expect(cs).toHaveAttribute('aria-pressed', 'true');
  await expect(button(dialog(a), 'Competitive')).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog(a).getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  await expect.poll(async () => (await game.request(alice, '/auth/user')).body.user.gamePreferences).toContain('csgo');
  await snap(a, 'english-compact');
});

test('production build serves the registered worker and its offline fallback', async ({ request }) => {
  const worker = await request.get('/service-worker.js');
  expect(worker.headers()['content-type']).toContain('javascript');
  const offline = await request.get('/offline.html');
  expect(await offline.text()).toContain('离线');
  const manifest = await request.get('/manifest.json');
  expect((await manifest.json()).short_name).toBe('WASD');
});

test('a burst of reconnect events cannot build a backlog ahead of ready', async ({ browser }) => {
  const a = await game.open(browser, alice);
  const b = await game.open(browser, bob, { language: 'zh-TW' });
  await start(a);
  await expect(dialog(a).getByText('正在寻找队友...')).toBeVisible();
  await button(b, '隨機雙排').click();
  await button(dialog(b), '開始匹配').click();
  await expect(button(dialog(a), '准备')).toBeVisible();
  let refreshes = 0;
  let release, seen;
  const first = new Promise(resolve => { seen = resolve; });
  const delayed = new Promise(resolve => { release = resolve; });
  await a.route('**/match/status?*', async route => {
    refreshes++;
    seen();
    await delayed;
    await route.fallback();
  });
  await a.evaluate(() => window.dispatchEvent(new Event('online')));
  await first;
  await a.evaluate(() => {
    for (let i = 0; i < 10; i++) window.dispatchEvent(new Event('online'));
  });
  await button(dialog(a), '准备').click();
  release();
  await expect(dialog(b).getByText('隊友已準備')).toBeVisible();
  expect(refreshes).toBeLessThanOrEqual(2);
});

test('reading one conversation preserves another friend’s pending unread badge', async ({ browser }) => {
  await game.request(alice, '/friends/add', { friendId: bob });
  await game.request(alice, '/friends/add', { friendId: chris });
  const a = await game.open(browser, alice);
  const b = await game.open(browser, bob);
  await button(a, '好友').click();
  await button(b, '好友').click();
  await button(a, '私信 PixelFox').click();
  await expect(dialog(a).getByRole('textbox')).toBeVisible();
  await button(b, '私信 晴空').click();
  await game.request(chris, '/messages/send', { recipientId: alice, content: '晚上见' });
  let release, seen;
  const delayed = new Promise(resolve => { release = resolve; });
  const inbox = new Promise(resolve => { seen = resolve; });
  await a.route('**/messages/conversations', async route => {
    seen();
    await delayed;
    await route.fallback();
  });
  await say(b, '还有几分钟？');
  await inbox;
  await expect(dialog(a).getByText('还有几分钟？')).toBeVisible();
  release();
  await a.keyboard.press('Escape');
  await expect(button(a, '私信 Nova').getByText('1')).toBeVisible({ timeout: 3500 });
  await expect(button(a, '私信 PixelFox').getByText('1')).toHaveCount(0);
});

test('opening a home feed card focuses that exact forum post', async ({ browser }) => {
  const titles = ['想找周末搭档', '排位心得', '地图攻略', '自定义模式', '练习服', '新赛季'];
  for (const title of titles) {
    await game.request(bob, '/posts', { title, gameName: 'Dota 2', content: '周末一起玩吧', type: 'discussion' });
  }
  const a = await game.open(browser, alice);
  await a.getByRole('heading', { name: titles[0] }).click();
  const target = a.getByRole('article').filter({ hasText: titles[0] });
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
});
