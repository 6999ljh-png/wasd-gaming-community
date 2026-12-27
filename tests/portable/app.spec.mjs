import { test, expect } from '@playwright/test';

const button = (root,name) => root.getByRole('button', { name, exact:true });
const dialog = page => page.getByRole('dialog');
async function capture(page, name) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(['duo','games','stories','players','scenes'].map(async name => {
      const img = new Image();
      img.src = '/art/' + name + '.webp';
      await img.decode();
    }));
  });
  await page.screenshot({ path: test.info().outputPath(name + '.png'), animations:'disabled' });
}
const errors = [];
test.beforeEach(async ({ context, page }) => {
  errors.length = 0;
  const observe = tab => {
    tab.on('pageerror', error => errors.push(error.message));
    tab.on('request', req => {
      if (req.url().startsWith('http') && new URL(req.url()).hostname !== '127.0.0.1') errors.push('external request: ' + new URL(req.url()).hostname);
    });
  };
  observe(page);
  context.on('page', observe);
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.hostname === '127.0.0.1' ? route.continue() : route.abort();
  });
  await page.goto('/');
  await expect(button(page.getByRole('banner'), '晴空')).toBeVisible();
});
test.afterEach(() => expect(errors).toEqual([]));

test('home, real search, game hub and the friends leaderboard', async ({ page }) => {
  await expect(page.getByText('亚海悬城进攻怎么打？', { exact:false }).first()).toBeVisible();
  await capture(page, 'home');
  await button(page, '搜索').click();
  await dialog(page).getByRole('searchbox').fill('无畏');
  await dialog(page).getByRole('button', { name:/无畏契约/ }).first().click();
  await expect(page.getByRole('heading', { name:'无畏契约' })).toBeVisible();
  await button(page,'排行榜').first().click();
  await button(page,'好友榜').click();
  await expect(page.getByRole('main').getByText('月白').first()).toBeVisible();
  await expect(page.getByRole('main').getByText('Kaze',{exact:true})).toHaveCount(0);
});

test('two actual player windows receive chat, ready and friend updates', async ({ page }) => {
  await button(page,'随机双排').click();
  await button(dialog(page),'开始匹配').click();
  const secondTab = page.waitForEvent('popup');
  await button(dialog(page),'打开队友窗口').click();
  const peer = await secondTab;
  await expect(button(dialog(peer),'开始匹配')).toBeVisible();
  await button(dialog(peer),'开始匹配').click();
  await expect(button(dialog(page),'准备')).toBeVisible();
  const input = dialog(page).getByPlaceholder('输入消息...');
  await input.fill('发个信号，我们下路见！');
  await input.press('Enter');
  await expect(dialog(peer).getByText('发个信号，我们下路见！')).toBeVisible({timeout:2000});
  await dialog(page).getByLabel('游戏 ID（选填）').fill('Sky#66');
  await button(dialog(page),'准备').click();
  await expect(dialog(peer).getByText('队友已准备')).toBeVisible();
  await expect(dialog(peer).getByText('Sky#66')).toHaveCount(0);
  await dialog(peer).getByLabel('游戏 ID（选填）').fill('Joy#88');
  await button(dialog(peer),'准备').click();
  await expect(dialog(page).getByText('Joy#88')).toBeVisible();
  await button(dialog(page),'加为好友').click();
  await expect(dialog(peer).getByText('已是好友')).toBeVisible();
  await capture(page,'duo');
  await button(dialog(page),'退出房间').click();
  await expect(dialog(peer).getByText('房间已结束，队友已退出或连接超时。')).toBeVisible();
  await peer.keyboard.press('Escape');
  await button(page,'好友').click();
  await button(page,'私信 栗子不加糖').click();
  await dialog(page).getByRole('textbox').fill('明晚再来？');
  await dialog(page).getByRole('textbox').press('Enter');
  await button(peer,'好友').click();
  await expect(button(peer,'私信 晴空').getByText('1')).toBeVisible();
  await button(peer,'私信 晴空').click();
  await expect(dialog(peer).getByText('明晚再来？')).toBeVisible();
});

test('a published post can be discussed, saved, reopened and deleted', async ({ page }) => {
  const title = '周五晚上五排集合';
  await button(page,'发帖').click();
  await dialog(page).getByLabel('标题').fill(title);
  await dialog(page).getByLabel('正文').fill('缺一位打野，八点见。');
  await dialog(page).getByLabel('标签').fill('五排 组队');
  await button(dialog(page),'发布').click();
  await expect(page.getByRole('heading',{ name:title })).toBeVisible();
  await button(page,'点赞').click();
  await expect(button(page,'点赞')).toHaveAttribute('aria-pressed','true');
  await button(page,'收藏').click();
  await expect(button(page,'取消收藏')).toBeVisible();
  await page.getByPlaceholder('说说你的看法…').fill('还差一人');
  await button(page,'发表评论').click();
  await expect(page.getByText('还差一人')).toBeVisible();
  await page.reload();
  await expect(page.getByText('还差一人')).toBeVisible();
  await button(page.getByRole('banner'),'晴空').click();
  await button(page,'我的收藏').click();
  await page.getByRole('heading',{name:title}).click();
  await button(page,'删除帖子').click();
  await button(dialog(page),'确认删除').click();
  await expect(page.getByRole('heading',{ name:'社区广场' })).toBeVisible();
  await expect(page.getByText(title)).toHaveCount(0);
});

test('event participation and profile changes survive reload', async ({ page }) => {
  await button(page, '活动').click();
  await button(page, '报名参加').first().click();
  await expect(button(page,'取消报名').first()).toBeVisible();
  await page.reload();
  await button(page,'取消报名').first().click();
  await expect(button(page,'取消报名')).toHaveCount(0);
  await button(page.getByRole('banner'),'晴空').click();
  await button(page,'编辑资料').click();
  await dialog(page).getByLabel('个人简介').fill('今晚打野，明天看海。');
  await button(dialog(page),'保存修改').click();
  await expect(dialog(page)).toBeHidden();
  await page.reload();
  await button(page.getByRole('banner'),'晴空').click();
  await button(page,'我的资料').click();
  await expect(page.getByText('今晚打野，明天看海。')).toBeVisible();
});

test('mobile navigation, theme and language persist and no content exceeds the viewport', async ({page}) => {
  for (const width of [1280,1024,820,768,430,390,360,320]) {
    await page.setViewportSize({width,height:844});
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await expect(button(page,'随机双排')).toBeInViewport();
    if (width === 390 || width === 1024) await capture(page,'home-' + width);
  }
  await page.setViewportSize({width:390,height:844});
  await button(page.getByRole('banner'),'晴空').click();
  await page.locator('.flyout button').filter({hasText:/浅色/}).click();
  await expect(page.locator('html')).toHaveClass(/light/);
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/light/);
  await expect(page.locator('.post-card').first()).toBeVisible();
  await capture(page,'mobile-light');
  await button(page.getByRole('banner'),'晴空').click();
  await page.locator('.flyout button').filter({hasText:/繁體中文/}).click();
  await expect(button(page,'隨機雙排')).toBeVisible();
  await button(page.getByRole('banner'),'晴空').click();
  await page.locator('.flyout button').filter({hasText:/English/}).click();
  await expect(button(page,'Random Duo')).toBeVisible();
});
test('real signup, logout, login, image attachment and a downloadable player card', async ({ page }) => {
  const header = page.getByRole('banner');
  const name = '暖橘';
  const email = 'new-player@example.test';
  const password = 'only-for-tests';
  const asset = 'src/public/art/players.webp';
  await button(header,'晴空').click();
  await button(page,'退出登录').click();
  await expect(button(header,'登录')).toBeVisible();
  await page.reload();
  await button(header,'登录').click();
  await button(dialog(page),'注册').click();
  await dialog(page).getByLabel('昵称').fill(name);
  await dialog(page).getByLabel('邮箱').fill(email);
  await dialog(page).getByLabel('密码').fill(password);
  await button(dialog(page),'注册').click();
  await button(header,name).click();
  await button(page,'退出登录').click();
  await button(header,'发帖').click();
  await button(dialog(page),'登录').click();
  await dialog(page).getByLabel('邮箱').fill(email);
  await dialog(page).getByLabel('密码').fill(password);
  await button(dialog(page),'登录').click();
  const title = '保存下来的草稿';
  await dialog(page).getByLabel('标题').fill(title);
  await dialog(page).getByLabel('正文').fill('配图在下面。');
  await dialog(page).locator('input[type=file]').setInputFiles(asset);
  await expect(dialog(page).locator('.upload-strip img')).toBeVisible();
  await page.keyboard.press('Escape');
  await button(header,'发帖').click();
  await expect(dialog(page).getByLabel('标题')).toHaveValue(title);
  await capture(page,'draft');
  await button(dialog(page),'发布').click();
  const img = page.getByRole('img',{name:title + ' 1'});
  await expect(img).toBeVisible();
  await img.click();
  await expect(dialog(page).getByRole('img',{name:title})).toBeVisible();
  await page.keyboard.press('Escape');
  await button(header,name).click();
  await button(page,'我的资料').click();
  await button(page,'编辑资料').click();
  await button(dialog(page),'头像6').click();
  await button(dialog(page),'无畏契约').click();
  await button(dialog(page),'保存修改').click();
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator('.identity .mini-game')).toHaveText('无畏契约');
  await capture(page,'profile');
  await button(page,'分享名片').click();
  await expect(dialog(page).getByRole('img',{name:'玩家名片'})).toBeVisible();
  const downloading = page.waitForEvent('download');
  await dialog(page).getByRole('link',{ name:'保存名片' }).click();
  const download = await downloading;
  await download.saveAs(test.info().outputPath('player-card.png'));
  expect(await download.failure()).toBeNull();
});

test('game library edits, event hosting and cancellation use the database', async ({ page }) => {
  const main = page.getByRole('main');
  await button(page, '全部游戏').click();
  await main.getByRole('button',{name:/我的世界/}).click();
  await button(page,'匹配队友').click();
  await expect(dialog(page).getByRole('button',{name:/我的世界/})).toHaveAttribute('aria-pressed','true');
  await capture(page,'setup');
  await page.keyboard.press('Escape');
  await button(page,'加入游戏库').click();
  await button(page,'已在游戏库').click();
  const row = page.locator('.library-row').filter({hasText:'我的世界'});
  await row.getByRole('spinbutton').fill('72');
  await row.getByRole('combobox').selectOption('completed');
  await button(row,'保存').click();
  await expect(button(row,'保存')).toBeDisabled();
  await expect(page.getByRole('status')).toBeVisible();
  await page.reload();
  await expect(row.getByRole('spinbutton')).toHaveValue('72');
  await expect(row.getByRole('combobox')).toHaveValue('completed');
  await button(row,'移除 我的世界').click();
  await expect(row).toHaveCount(0);
  await button(page,'活动').click();
  await button(page,'发起活动').click();
  await dialog(page).getByLabel('活动名称').fill('周三峡谷见');
  await dialog(page).getByLabel('人数上限').fill('5');
  await dialog(page).getByLabel('活动说明').fill('先热身半小时！');
  await button(dialog(page),'发布活动').click();
  await expect(main.getByText('先热身半小时！')).toBeVisible();
  await page.reload();
  await expect(main.getByText('先热身半小时！')).toBeVisible();
  await capture(page,'events');
  await button(main,'取消活动').first().click();
  await button(dialog(page),'确认取消').click();
  await expect(dialog(page)).toBeHidden();
  await button(main,'往期活动').click();
  await expect(main.getByText('周三峡谷见')).toBeVisible();
  await expect(main.getByText(/已取消/).first()).toBeVisible();
});
test('a comment arrives in the author’s open tab, with a readable notification linking back to that post', async ({context,page}) => {
  const peer = await context.newPage();
  const post = '#/post/post%3Asample-8';
  await page.goto('/' + post);
  await expect(page.locator('article h1')).toHaveText('你最喜欢哪一场绝地翻盘？');
  await peer.goto('/?player=2' + post);
  await expect(button(peer.getByRole('banner'),'栗子不加糖')).toBeVisible();
  const comment = '当时我们一直到最后一波都没有放弃。';
  await peer.getByPlaceholder('说说你的看法…').fill(comment);
  await button(peer,'发表评论').click();
  await expect(page.getByText(comment)).toBeVisible({ timeout:5000 });
  await expect(button(page,'通知').locator('i')).toBeVisible();
  await button(page,'首页').click();
  await button(page,'通知').click();
  await dialog(page).getByText(comment).click();
  await expect(page.locator('article h1')).toHaveText('你最喜欢哪一场绝地翻盘？');
  await expect(button(page,'通知').locator('i')).toHaveCount(0);
  await peer.close();
});

test('small screens keep profile, posts, library, leaderboards and activity pages within bounds', async ({ page }) => {
  await page.setViewportSize({width:320,height:690});
  await expect(page.locator('.post-card').first()).toBeVisible();
  for (const path of ['forum','games','game/valorant','library','friends','leaderboard','events','personal','post/post%3Asample-0']) {
    await page.goto('/#/' + path);
    await expect(page.locator('main h1')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth),{ message:path }).toBeLessThanOrEqual(1);
    if (['leaderboard','events','personal','post/post%3Asample-0'].includes(path))
      await capture(page,'phone-' + path.split('/')[0]);
  }
  await button(page.getByRole('banner'),'发帖').click();
  await expect(dialog(page)).toBeVisible();
  await expect.poll(() => dialog(page).evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.keyboard.press('Escape');
  await button(page,'随机双排').click();
  await expect(button(dialog(page),'开始匹配')).toBeVisible();
  await expect.poll(() => dialog(page).evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await capture(page,'phone-duo');
});
test('returning from a post restores the feed filter, sort order and scroll position', async ({page}) => {
  await button(page,'攻略').click();
  await page.getByLabel('排序').selectOption('popular');
  await expect(page.locator('.post-card')).toHaveCount(2);
  await page.evaluate(() => window.scrollTo(0, 400));
  const y = await page.evaluate(() => scrollY);
  expect(y).toBeGreaterThan(100);
  await page.locator('.post-card h3').first().click();
  await expect(page.locator('.full-story')).toBeVisible();
  await button(page,'返回').click();
  await expect(button(page,'攻略')).toHaveAttribute('aria-pressed','true');
  await expect(page.getByLabel('排序')).toHaveValue('popular');
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(y);
});

test('two copies of the same account do not retain private information after logout', async ({context,page}) => {
  const other = await context.newPage();
  await other.goto('/#/friends');
  await expect(other.locator('.friends-grid')).toBeVisible();
  await button(page.getByRole('banner'),'晴空').click();
  await button(page,'退出登录').click();
  await expect(button(other.getByRole('banner'),'登录')).toBeVisible();
  await expect(other.locator('.friends-grid')).toHaveCount(0);
  await button(page.getByRole('banner'),'登录').click();
  await button(dialog(page),'使用体验账号').click();
  await expect(other.locator('.friends-grid')).toBeVisible();
  await other.close();
});
