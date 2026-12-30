import {test,expect} from '@playwright/test';
import {btn,lobby,localParty} from './duo-browser.mjs';
import {site} from '../worker/release-format.mjs';

test.setTimeout(60_000);

test('skip navigation keeps the route and keyboard activation follows each destination', {tag:'@cross-browser'},async({browser})=>{
  await localParty(browser,async({host,visit})=>{
    const p=await visit(host,'home',{isMobile:false,hasTouch:false},false);
    const main=p.getByRole('main');
    await expect(p.locator('.match-launch')).toBeVisible();
    const url=p.url();
    await p.keyboard.press('Tab');
    const skip=p.getByRole('link',{name:'跳到主要内容'});
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await p.keyboard.press('Enter');
    await expect(main).toBeFocused();
    await expect(p).toHaveURL(url);
    await p.keyboard.press('Tab');
    await expect(main.locator(':focus')).toHaveCount(1);
    const tabs=p.getByRole('navigation',{name:'主导航'});
    await tabs.getByRole('button',{name:'社区'}).press('Enter');
    await expect(p.locator('.stream-bar')).toBeVisible();
    await expect(main).toHaveAccessibleName('社区');
    await expect(main).toBeFocused();
    await tabs.getByRole('button',{name:'组队'}).press('Space');
    await expect(main).toHaveAccessibleName('组队大厅');
    await expect(main).toBeFocused();
    await p.keyboard.press('Control+k');
    const dialog=p.getByRole('dialog');
    await expect(dialog.getByRole('searchbox')).toBeFocused();
    await dialog.getByRole('button',{name:'英雄联盟',exact:true}).press('Enter');
    await expect(main).toHaveAccessibleName('英雄联盟');
    await expect(main).toBeFocused();
    await expect(dialog).toHaveCount(0);
    await tabs.getByRole('button',{name:'匹配'}).click();
    await expect(p.locator('.match-launch')).toBeVisible();
    await expect(main).not.toBeFocused();
  });
});

test('dialogs expose hints and mismatched passwords point to the editable field', {tag:'@cross-browser'},async({browser})=>{
  await localParty(browser,async({visit})=>{
    const p=await visit({headers:{Origin:site}},'home',{},false);
    const dialog=p.getByRole('dialog');
    await p.locator('.quick-summary').tap();
    await expect(dialog).toHaveAccessibleDescription('选择游戏后可设置专属玩法');
    await p.keyboard.press('Escape');
    await p.locator('.sign').tap();
    await dialog.getByRole('button',{name:'注册账号'}).click();
    const username=dialog.getByRole('textbox',{name:'WASD 账号',exact:true});
    await expect(username).toHaveAccessibleDescription('3–40 位英文字母、数字或下划线');
    await username.fill('local_access');
    await dialog.getByLabel('玩家昵称').fill('小青');
    const fields=dialog.locator('[autocomplete=new-password]');
    await fields.first().fill('test-pass-a');
    await fields.last().fill('test-pass-b');
    await dialog.locator('.stack > .btn.solid').click();
    await expect(fields.last()).toHaveAttribute('aria-invalid','true');
    await expect(fields.last()).toHaveAccessibleDescription('两次输入的密码不一致。');
    await expect(fields.last()).toBeFocused();
    await fields.last().fill('test-pass-a');
    await expect(fields.last()).not.toHaveAttribute('aria-invalid','true');
    await expect(dialog.getByRole('alert')).toHaveCount(0);
  });
});

test('duo readiness updates announce the state without reading out private game IDs',async({browser})=>{
  await localParty(browser,async({a,b})=>{
    for(const p of [a,b]){
      await btn(p.locator('.top-inner nav'),'匹配').click();
      await p.locator('.game-strip [data-game="lol"]').click();
      await p.locator('.match-launch').click();
      if(p===a)await expect(p.getByRole('timer',{name:'已等待时间'})).toBeVisible();
    }
    const team=lobby(b).locator('.duo-team');
    await expect(team.getByRole('timer',{name:'剩余准备时间'})).toBeVisible();
    const input=lobby(a).getByRole('textbox',{name:'游戏 ID（选填）'});
    await expect(input).toHaveAccessibleDescription('双方准备后才会互相显示游戏 ID。');
    await input.fill('demo#1234');
    await btn(lobby(a),'准备').click();
    await expect(team.getByRole('status')).toHaveText('队友已准备');
    await btn(team,'准备').click();
    await expect(team).toContainText('demo#1234');
    await expect(team.getByRole('status')).toHaveText('双方已准备');
    await expect(team.locator('[aria-live],[role="status"]').filter({hasText:'demo#1234'})).toHaveCount(0);
  });
});
