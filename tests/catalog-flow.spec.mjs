import {test,expect} from '@playwright/test';
import {btn,localParty,shot,fits} from './duo-browser.mjs';

test.use({browserName:'webkit'});
test.setTimeout(90000);
const jump=(p,to)=>p.evaluate(hash=>location.hash='#/'+hash,to);
test('phone catalog, aliases, compound filters and requests use the same games as matching',async({browser})=>{
  await localParty(browser,async({a,b,guest})=>{
    await jump(a,'games');
    const games=a.locator('.catalog .game-card');
    await expect(games).toHaveCount(16);
    await a.locator('.catalog .game-card img').evaluateAll(imgs=>Promise.all(imgs.map(i=>{i.loading='eager';return i.decode();})));
    await fits(a);await shot(a,'catalog');
    await games.last().evaluate(el=>el.scrollIntoView({block:'center'}));
    await shot(a,'catalog-more');
    await a.evaluate(()=>window.scrollTo(0,0));
    const search=a.locator('.directory input[type=search]');
    await search.fill('sjz');
    await expect(games).toHaveCount(1);await expect(games).toContainText('三角洲行动');
    await search.fill('');await btn(a,'手游').click();
    await a.getByLabel('游戏类型').selectOption('射击');
    await expect(games).toHaveCount(2);
    await shot(a,'filter');
    await btn(a,'提名与投票').click();
    await a.getByLabel('提名游戏').fill('胡闹厨房 2');
    await btn(a,'提名').click();
    await expect(a.locator('.wish-row')).toContainText('已支持');
    await guest.ask('/games/wishes',{title:'胡闹厨房 2',support:true});
    await a.keyboard.press('Escape');await btn(a,'提名与投票').click();
    await expect(a.locator('.wish-row')).toContainText('2');
    await a.keyboard.press('Escape');
    await games.filter({hasText:'三角洲行动'}).click();await btn(a.locator('main'),'匹配队友').click();
    const match=a.getByRole('dialog');
    await match.locator('.game-criteria summary').click();
    await match.getByLabel('设备').selectOption('pc');
    await match.getByLabel('行动模式').selectOption('extraction');
    await match.getByLabel('行动地图').selectOption('dam');
    await fits(a);
    await match.locator('.game-criteria').evaluate(el=>el.scrollIntoView({block:'center'}));
    await shot(a,'criteria');
    await btn(match,'开始匹配').click();
    await expect(a.locator('.duo-progress')).toContainText('零号大坝');
    const room=await guest.ask('/match/join',{ticketId:crypto.randomUUID(),game:'delta',mode:'casual',mic:true,
      rules:{platform:'pc',operation:'extraction',map:'dam'}});
    expect(room.status).toBe('found');
    await expect(a.locator('.pair-details')).toContainText('零号大坝',{timeout:11000});
    await fits(b);
  });
});

test('home and game hubs put favorites and playing titles first and show only public activity',async({browser})=>{
  await localParty(browser,async({host,guest,visit})=>{
    await host.ask('/users/'+host.id+'/game-preferences',{gameId:'honor'});
    await host.ask('/users/'+host.id+'/games',{gameId:'itt',gameName:'双人成行',status:'playing',playTime:1});
    const reader=await visit(host,'home');
    const tiles=reader.locator('.game-strip .hub-tile');
    await expect(tiles.first()).toContainText('王者荣耀');
    await expect(tiles.nth(1)).toContainText('双人成行');
    await expect(tiles).toHaveCount(16);
    await fits(reader);await shot(reader,'play-first');
    const {ticketId}=await guest.ask('/match/join',{ticketId:crypto.randomUUID(),game:'honor',mode:'casual',mic:false,
      rules:{channel:'qq',lane:'top'},listed:true});
    await jump(reader,'games');
    const cards=reader.locator('.catalog .game-card');
    await expect(cards.first()).toContainText('王者荣耀');
    await expect(cards.first().locator('.game-live')).toContainText('1 人找双排');
    await expect(cards.nth(1)).toContainText('双人成行');
    await fits(reader);await shot(reader,'active-hub');
    await guest.ask('/match/listing',{ticketId,listed:false});
    await reader.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await expect(reader.locator('.game-live')).toHaveCount(0);
  });
});
