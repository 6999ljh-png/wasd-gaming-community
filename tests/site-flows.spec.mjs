import { openDuoSetup } from './match-ui.mjs';
import {test,expect} from '@playwright/test';
import {btn,localParty} from './duo-browser.mjs';

test.setTimeout(80000);
const jump=(p,path)=>p.evaluate(path=>location.hash='#/'+path,path);
const sheet=p=>p.locator('.hub-sheet').last();
const get=(p,name)=>p.getByLabel(name,{exact:true});

test('event name Enter cannot publish an unfinished event; an explicit publish makes a single event',async({browser})=>{
  await localParty(browser,async({a,host})=>{
    await jump(a,'events');
    await btn(a,'发起活动').click();
    const s=sheet(a);
    const name=s.locator('input[name=title]');
    await name.fill('周末练习赛');
    await name.press('Enter');
    await s.locator('textarea').fill('一起练习新地图',{timeout:3500});
    await expect(s.locator('button.btn.solid')).toBeVisible();
    expect((await host.ask('/events')).events).toHaveLength(0);
    await btn(s,'发布活动').click();
    await expect(a.locator('.selected-event')).toContainText('一起练习新地图');
    expect((await host.ask('/events')).events).toHaveLength(1);
  });
});

test('canceling account closure forgets confirmation fields and keeps profile edits',async({browser})=>{
  await localParty(browser,async({a})=>{
    await jump(a,'personal');
    await btn(a,'编辑资料').click();
    const s=sheet(a);
    await s.locator('textarea').fill('保留这次的自我介绍');
    await btn(s,'注销 WASD 账号').click();
    await s.locator('input:not([type=password])').fill('冬青');
    await s.locator('input[type=password]').fill('test-placeholder');
    await btn(s,'取消').click();
    await expect(s.locator('textarea')).toHaveValue('保留这次的自我介绍');
    await btn(s,'注销 WASD 账号').click();
    await expect(s.locator('input[type=password]')).toHaveValue('');
    await expect(s.locator('input:not([type=password])')).toHaveValue('');
    await expect(btn(s,'永久删除')).toBeDisabled();
    await btn(s,'取消').click();
  });
});

test('nickname Enter does not save unfinished profile edits',async({browser})=>{
  await localParty(browser,async({a})=>{
    await jump(a,'personal');
    await btn(a,'编辑资料').click();
    const s=sheet(a);
    await get(s,'昵称').fill('秋风');
    await get(s,'昵称').press('Enter');
    await expect(s.locator('textarea')).toBeFocused();
    await s.locator('textarea').fill('只在保存后生效');
    await btn(s,'保存修改').click();
    await expect(a.locator('.identity')).toContainText('只在保存后生效');
  });
});

test('game search cannot carry a hidden selection from random duo into a squad',async({browser})=>{
  await localParty(browser,async({a})=>{
    await openDuoSetup(a);
    const s=a.locator('.duo-setup');
    await s.getByRole('searchbox').fill('双人成行');
    const result=s.locator('.duo-games button');
    await expect(result).toHaveCount(1);
    await expect(result).toHaveAttribute('aria-pressed','false');
    await expect(btn(s,'邀请好友')).toBeDisabled();
    await expect(s.locator('.duo-start .duo-primary')).toBeDisabled();
    await expect(s.locator('.switch-squad')).toBeDisabled();
    await result.click();
    await s.locator('.switch-squad').click();
    await expect(get(a,'筛选游戏')).toHaveValue('itt');
  });
});

test('squad capacity filters cannot exclude every possible team after switching games',async({browser})=>{
  await localParty(browser,async({a})=>{
    await jump(a,'squads');
    const size=get(a,'筛选人数');
    await size.selectOption('5');
    await get(a,'筛选游戏').selectOption('itt');
    await expect(size).toHaveValue('0');
    await expect(size.locator('option')).toHaveCount(2);
    await size.selectOption('2');
    await get(a,'筛选游戏').selectOption('');
    await expect(size).toHaveValue('2');
    await expect(size.locator('option')).toHaveCount(5);
  });
});

test('canceling room-code entry clears the previous invitation including its share URL',async({browser})=>{
  await localParty(browser,async({a})=>{
    await jump(a,'squads/012345ABCDEF');
    const code=sheet(a).getByPlaceholder('XXXX XXXX XXXX');
    await expect(code).toHaveValue('012345ABCDEF');
    await a.keyboard.press('Escape');
    await expect(sheet(a)).toHaveCount(0);
    await btn(a,'房间码加入').click();
    await expect(code).toHaveValue('');
    await expect(a).toHaveURL(/#\/squads$/);
    await code.fill('0000 1111 2222');
    await a.keyboard.press('Escape');
    await btn(a,'房间码加入').click();
    await expect(code).toHaveValue('');
  });
});

test('library refresh merges new hours without overwriting a locally edited status',async({browser})=>{
  await localParty(browser,async({host,visit})=>{
    const url='/users/'+host.id+'/games';
    const item={gameId:'itt',gameName:'双人成行',status:'playing',playTime:1.5};
    await host.ask(url,item);
    const p=await visit(host,'library');
    const row=p.locator('.library-row');
    const hours=row.locator('input'),status=row.locator('select');
    await expect(hours).toHaveValue('1.5');
    await status.selectOption('completed');
    await host.ask(url+'/itt',{...item,playTime:9.5},'PUT');
    await p.evaluate(()=>window.dispatchEvent(new Event('online')));
    await expect(hours).toHaveValue('9.5');
    await expect(status).toHaveValue('completed');
    await btn(row,'保存').click();
    await expect(p.getByText('游戏库已更新',{exact:true})).toBeVisible();
    expect((await host.ask(url)).games[0]).toMatchObject({playTime:9.5,status:'completed'});
    await host.ask(url+'/itt',{...item,status:'wishlist'},'PUT');
    await p.evaluate(()=>window.dispatchEvent(new Event('online')));
    await expect(status).toHaveValue('wishlist');
    await expect(hours).toHaveValue('1.5');
  });
});

test('returning from a game restores its search, platform and genre only in that history entry',async({browser})=>{
  await localParty(browser,async({a})=>{
    await jump(a,'games');
    const input=a.locator('.directory-tools input');
    await input.fill('双人成行');
    await btn(a,'PC').click();
    await get(a,'游戏类型').selectOption('合作');
    await a.locator('.game-card').click();
    await expect(a).toHaveURL(/#\/game\/itt$/);
    await a.goBack();
    await expect(input).toHaveValue('双人成行');
    await expect(btn(a,'PC')).toHaveAttribute('aria-pressed','true');
    await expect(get(a,'游戏类型')).toHaveValue('合作');
    await jump(a,'friends');
    await expect(a.locator('.sync-mode')).toBeVisible();
    await jump(a,'games');
    await expect(input).toHaveValue('');
  });
});

test('global search accepts Chinese hashtag punctuation and game aliases for events',async({browser})=>{
  await localParty(browser,async({host,guest,visit})=>{
    const title='周五练习搭子';
    await host.ask('/posts',{title,content:'今晚练习',type:'discussion',tags:['新手训练'],gameName:'英雄联盟'});
    const event='小队练习赛';
    await guest.ask('/events',{title:event,description:'新手可参加',game:'英雄联盟',type:'practice',maxParticipants:12,
      startDate:new Date(Date.now()+7200000).toISOString(),endDate:new Date(Date.now()+10800000).toISOString()});
    const p=await visit(host,'home');
    await btn(p,'搜索').click();
    const input=sheet(p).getByRole('searchbox');
    await input.fill('＃ 新手训练');
    await expect(sheet(p).getByText('#新手训练',{exact:true})).toBeVisible();
    await expect(sheet(p).getByText(title,{exact:true})).toBeVisible();
    await input.fill('LOL');
    await expect(sheet(p).getByText(event,{exact:true})).toBeVisible();
    await sheet(p).getByText(event,{exact:true}).click();
    await expect(p.locator('.selected-event')).toContainText(event);
  });
});

test('a slow mark-as-read cannot take over navigation when a player has moved on',async({browser})=>{
  await localParty(browser,async({a,host,guest})=>{
    await guest.ask('/connections/'+host.id,{},'PUT');
    await btn(a,'通知').click();
    const read=Promise.withResolvers();
    const slow='**/api/1/notifications/*/read';
    await a.route(slow,async route=>{await read.promise;await route.fallback();});
    const response=a.waitForResponse(slow);
    try{
      await Promise.all([a.waitForRequest(slow),a.locator('.notes-list button').filter({hasText:'关注了你'}).click()]);
      await jump(a,'games');
      await expect(a.locator('.directory-tools')).toBeVisible();
    }finally{read.resolve();}
    await (await response).finished();
    await btn(a,'通知').click();
    await expect(a.locator('.notes-list button').filter({hasText:'关注了你'})).not.toHaveClass(/unread/);
    await expect(a).toHaveURL(/#\/games$/);
  });
});

// Pause a single local request so subsequent input happens before its response.
async function pauseRequest(page,pattern,submit,during){
  const gate=Promise.withResolvers();
  await page.route(pattern,async route=>{await gate.promise;await route.fallback();},{times:1});
  const response=page.waitForResponse(pattern,{timeout:15000});
  try{
    await Promise.all([page.waitForRequest(pattern,{timeout:8000}),submit()]);
    await during();
  }finally{
    gate.resolve();
    await (await response).finished();
  }
}

test('a pending friend request cannot close a search opened after dismissal',async({browser})=>{
  await localParty(browser,async({a,guest})=>{
    await btn(a,'添加好友').first().click();
    await sheet(a).locator('input').fill(guest.id);
    const search=a.locator('.search-sheet input');
    await pauseRequest(a,'**/api/1/friends/add',()=>btn(sheet(a),'发送申请').click(),async()=>{
      await a.keyboard.press('Escape');
      await btn(a,'搜索').click();
      await search.fill('我的搜索');
    });
    await expect(a.getByText('已发送好友申请',{exact:true})).toBeVisible();
    await expect(search).toHaveValue('我的搜索');
  },{alreadyFriends:false});
});

test('game nominations keep the next draft when the earlier submission returns',async({browser})=>{
  await localParty(browser,async({a})=>{
    await jump(a,'games');
    await btn(a,'提名与投票').click();
    const input=get(a,'提名游戏');
    await input.fill('深岩银河');
    await expect(sheet(a).locator('.animate-spin')).toHaveCount(0);
    await pauseRequest(a,'**/api/1/games/wishes',()=>btn(sheet(a),'提名').click(),()=>input.fill('森林之子'));
    await expect(sheet(a).locator('.wish-row')).toContainText('已支持');
    await expect(input).toHaveValue('森林之子');
    await btn(sheet(a),'提名').click();
    await expect(sheet(a).locator('.wish-row')).toHaveCount(2);
    await expect(input).toHaveValue('');
  });
});

test('reply controls and the open emoji palette cannot change a comment in flight',async({browser})=>{
  await localParty(browser,async({a,host,guest})=>{
    const {post}=await host.ask('/posts',{title:'晚间组队练习',content:'晚上有人吗',type:'discussion',tags:[],gameName:'英雄联盟'});
    await guest.ask('/posts/'+post.id+'/comments',{content:'我也参加'});
    await jump(a,'post/'+encodeURIComponent(post.id));
    const thread=a.locator('.thread');
    await btn(thread,'回复').first().click();
    await thread.locator('textarea').fill('欢迎');
    await btn(thread,'评论表情').click();
    const emoji=thread.locator('.emoji-strip button').first();
    await expect(emoji).toBeEnabled();
    await pauseRequest(a,'**/api/1/posts/*/comments',()=>btn(thread,'发送回复').click(),async()=>{
      await expect(emoji).toBeDisabled({timeout:1500});
      await expect(btn(thread,'取消回复')).toBeDisabled();
      await expect(btn(thread,'只看楼主')).toBeDisabled();
    });
    await expect(thread.locator('.reply')).toHaveCount(2);
    await expect(btn(thread,'只看楼主')).toBeEnabled();
    await expect(thread.locator('textarea')).toHaveValue('');
  });
});

test('leaving during event publication keeps the newly opened page and dialog',async({browser})=>{
  await localParty(browser,async({a})=>{
    await jump(a,'events');
    await btn(a,'发起活动').click();
    await sheet(a).locator('input[name=title]').fill('周末趣味赛');
    const search=a.locator('.search-sheet input');
    await pauseRequest(a,'**/api/1/events',()=>btn(sheet(a),'发布活动').click(),async()=>{
      await expect(sheet(a).locator('input[name=title]')).toBeDisabled();
      await expect(sheet(a).locator('textarea')).toBeDisabled();
      await a.goBack();
      await expect(a.locator('.sync-mode')).toBeVisible();
      await btn(a,'搜索').click();
      await search.fill('双人成行');
    });
    await expect(a.getByText('活动已发布',{exact:true})).toBeVisible({timeout:3200});
    await expect(search).toHaveValue('双人成行');
    await expect(a).toHaveURL(/#\/friends$/);
  });
});

test('profile fields lock during save, and a finished save cannot dismiss the next dialog',async({browser})=>{
  await localParty(browser,async({a})=>{
    await jump(a,'personal');
    await btn(a,'编辑资料').click();
    const s=sheet(a);
    await s.locator('textarea').fill('新简介');
    await pauseRequest(a,'**/api/1/users/*/profile',()=>btn(s,'保存修改').click(),async()=>{
      await expect(get(s,'昵称')).toBeDisabled({timeout:1100});
      await expect(s.locator('textarea')).toBeDisabled();
      await expect(s.locator('.preference-choices button').first()).toBeDisabled();
      await a.goBack();
      await expect(a.locator('.sync-mode')).toBeVisible();
      await btn(a,'搜索').click();
    });
    await expect(a.getByText('资料已保存',{exact:true})).toBeVisible();
    await expect(a.locator('.search-sheet')).toBeVisible();
  });
});

test('post completion after navigating away cannot erase the next local draft',async({browser})=>{
  await localParty(browser,async({a,host})=>{
    await jump(a,'forum');
    const editor=a.locator('.write-sheet');
    await btn(a,'发帖').click();
    await get(editor,'标题').fill('这周一起玩吧');
    await get(editor,'正文').fill('大家周五有空吗');
    await pauseRequest(a,'**/api/1/posts',()=>btn(editor,'发布').click(),async()=>{
      await a.goBack();
      await expect(a.locator('.sync-mode')).toBeVisible();
      await btn(a,'发帖').click();
      await expect(get(editor,'标题')).toHaveValue('');
      await get(editor,'标题').fill('另一条未发的动态');
      await get(editor,'正文').fill('周六大家也可以来');
    });
    await expect(a.getByText('帖子已发布',{exact:true})).toBeVisible({timeout:3100});
    await expect(get(editor,'标题')).toHaveValue('另一条未发的动态');
    await a.keyboard.press('Escape');
    await btn(a,'发帖').click();
    await expect(get(editor,'标题')).toHaveValue('另一条未发的动态');
    await btn(editor,'发布').click();
    await expect(a).toHaveURL(/#\/post\//);
    expect((await host.ask('/posts')).posts.map(p=>p.title)).toEqual(expect.arrayContaining(['这周一起玩吧','另一条未发的动态']));
  });
});

test('a rejected publication after Back preserves the new draft for a later retry',async({browser})=>{
  await localParty(browser,async({a,host})=>{
    await jump(a,'forum');
    const editor=a.locator('.write-sheet');
    await btn(a,'发帖').click();
    await get(editor,'正文').fill('这条暂时没有发布');
    const endpoint='**/api/1/posts';
    await a.route(endpoint,route=>route.fulfill({status:429,json:{error:'Retry later'}}),{times:1});
    await pauseRequest(a,endpoint,()=>btn(editor,'发布').click(),async()=>{
      await a.goBack();
      await expect(a.locator('.sync-mode')).toBeVisible();
      await btn(a,'发帖').click();
      await get(editor,'正文').fill('重新进入后写下的内容');
    });
    await expect(a.locator('.toast')).toContainText('请检查我的帖子');
    await a.keyboard.press('Escape');
    await btn(a,'发帖').click();
    await expect(get(editor,'正文')).toHaveValue('重新进入后写下的内容');
    expect((await host.ask('/posts')).posts).toHaveLength(0);
  });
});

test('a direct message in flight stays locked after reopening and clears when delivered',async({browser})=>{
  await localParty(browser,async({a,host,guest})=>{
    const open=a.locator('.message-friend').first(),chat=a.locator('.friend-chat-dialog .community-chat');
    await open.click();
    const input=chat.locator('input');
    await input.fill('这条只发一次');
    await pauseRequest(a,'**/api/1/messages/send',()=>input.press('Enter'),async()=>{
      await a.keyboard.press('Escape');
      await open.click();
      await expect(input).toHaveValue('这条只发一次');
      await expect(chat.locator('button[type=submit]')).toBeDisabled({timeout:1500});
    });
    await expect(input).toHaveValue('');
    await expect(chat.locator('.chat-line.self')).toContainText('这条只发一次',{timeout:9000});
    await input.fill('下一条留在这里');
    await a.keyboard.press('Escape');
    await open.click();
    await expect(input).toHaveValue('下一条留在这里');
    expect((await host.ask('/messages/'+guest.id)).messages).toHaveLength(1);
  });
});

test('online friends really opens from recent teammates and keeps the friend search',async({browser})=>{
  await localParty(browser,async({a})=>{
    const filters=a.locator('.friend-filters'),online=filters.getByRole('button',{name:/^在线/});
    await get(filters,'搜索昵称或 WASD 号').fill('夏日');
    await btn(filters,'最近队友').click();
    await expect(a).toHaveURL(/#\/friends\/recent$/);
    await online.click();
    await expect(online).toHaveAttribute('aria-pressed','true');
    await expect(get(filters,'搜索昵称或 WASD 号')).toHaveValue('夏日');
    await filters.getByRole('button',{name:/^全部/}).click();
    await expect(online).toHaveAttribute('aria-pressed','false');
    await expect(get(filters,'搜索昵称或 WASD 号')).toHaveValue('夏日');
  });
});

test('squad chat follows its in-flight message when switching away from the squad and back',async({browser})=>{
  await localParty(browser,async({a})=>{
    await jump(a,'squads');
    await btn(a,'创建小队').click();
    await btn(sheet(a),'创建小队').click();
    const chat=a.locator('.sq-chat'),input=chat.locator('input');
    await input.fill('小队消息一次送达');
    await pauseRequest(a,'**/api/1/squads/update',()=>input.press('Enter'),async()=>{
      await jump(a,'friends');
      await expect(a.locator('.sync-mode')).toBeVisible();
      await a.locator('.party-dock button').click();
      await expect(input).toHaveValue('小队消息一次送达');
      await expect(btn(chat,'发送')).toBeDisabled({timeout:1500});
    });
    await expect(input).toHaveValue('');
    await expect(chat.locator('.sq-log .mine')).toHaveCount(1,{timeout:12000});
    await input.fill('这是下一条');
    await expect(btn(chat,'发送')).toBeEnabled();
  });
});

test('after confirming an event cancellation the old keep action is no longer offered',async({browser})=>{
  await localParty(browser,async({host,visit})=>{
    const {event}=await host.ask('/events',{title:'今晚见',description:'新手可参加',game:'英雄联盟',type:'practice',maxParticipants:12,
      startDate:new Date(Date.now()+3600000).toISOString(),endDate:new Date(Date.now()+7200000).toISOString()});
    const p=await visit(host,'events/'+encodeURIComponent(event.id));
    await btn(p,'取消活动').click();
    await pauseRequest(p,'**/api/1/events/*/cancel',()=>btn(sheet(p),'确认取消').click(),async()=>{
      await expect(btn(sheet(p),'保留活动')).toBeDisabled({timeout:1300});
      await p.keyboard.press('Escape');
      await expect(btn(sheet(p),'确认取消')).toBeDisabled();
    });
    await expect(sheet(p)).toHaveCount(0);
    await expect(p.locator('.selected-event')).toContainText('已取消');
  });
});

test('unblocking cannot be canceled once the request is committed',async({browser})=>{
  await localParty(browser,async({host,guest,visit})=>{
    await host.ask('/blocks',{peer:guest.id});
    const p=await visit(host,'privacy');
    await btn(p,'解除拉黑').first().click();
    await pauseRequest(p,'**/api/1/blocks/*',()=>btn(sheet(p),'确认解除').click(),async()=>{
      await expect(btn(sheet(p),'取消')).toBeDisabled({timeout:1300});
      await p.keyboard.press('Escape');
      await expect(btn(sheet(p),'确认解除')).toBeDisabled();
    });
    await expect(sheet(p)).toHaveCount(0);
    await expect(btn(p,'解除拉黑')).toHaveCount(0);
    expect((await host.ask('/friends')).blocked).toHaveLength(0);
  });
});

test('leaving a squad in the background does not redirect the next page',async({browser})=>{
  await localParty(browser,async({a})=>{
    await jump(a,'squads');
    await btn(a,'创建小队').click();
    await btn(sheet(a),'创建小队').click();
    await btn(a,'解散小队').click();
    await pauseRequest(a,'**/api/1/squads/update',()=>btn(sheet(a),'确认').click(),async()=>{
      await a.goBack();
      await expect(a.locator('.sync-mode')).toBeVisible();
      await expect(a.locator('.party-dock')).toBeVisible();
    });
    await expect(a.locator('.party-dock')).toHaveCount(0);
    await expect(a).toHaveURL(/#\/friends$/);
  });
});

test('a late event shows when it ends on a different calendar date',async({browser})=>{
  await localParty(browser,async({host,visit})=>{
    const start=new Date(Date.now()+86400000);
    start.setUTCHours(15,30,0,0);
    const {event}=await host.ask('/events',{title:'周末深夜场',description:'跨天挑战',game:'英雄联盟',type:'practice',maxParticipants:12,
      startDate:start.toISOString(),endDate:new Date(start.getTime()+7200000).toISOString()});
    const p=await visit(host,'events/'+encodeURIComponent(event.id),{timezoneId:'Asia/Shanghai'});
    await expect(p.locator('.selected-event .event-info')).toContainText(/23:30.*次日.*01:30/);
  });
});

test('a squad request locks the selected game and options until the server responds',async({browser})=>{
  await localParty(browser,async({a})=>{
    await jump(a,'squads/itt');
    await btn(a,'创建小队').click();
    const s=sheet(a);
    await pauseRequest(a,'**/api/1/squads/enter',()=>btn(s,'创建小队').click(),async()=>{
      await expect(s.locator('select').first()).toBeDisabled({timeout:1200});
      await expect(s.locator('.sq-size button').first()).toBeDisabled();
      await expect(s.locator('.sq-check input').first()).toBeDisabled();
    });
    await expect(a.locator('.sq-room')).toContainText('双人成行');
  });
});

test('a prior delivery error does not follow a new message, and retrying a lost receipt is idempotent',async({browser})=>{
  await localParty(browser,async({a,host,guest})=>{
    const open=a.locator('.message-friend').first(),chat=a.locator('.friend-chat-dialog .community-chat');
    const input=chat.locator('input'),error=chat.getByRole('alert');
    const ids=[];
    await a.route('**/api/1/messages/send',async route=>{
      const body=route.request().postDataJSON();
      ids.push(body.id);
      if(ids.length===1)return route.fulfill({status:429,json:{error:429}});
      if(ids.length===2){
        await host.ask('/messages/send',body);
        return route.abort('failed');
      }
      return route.fallback();
    });
    await open.click();
    await input.fill('发送失败的一条');
    await input.press('Enter');
    await expect(error).toBeVisible();
    await input.fill('换个话题');
    await a.keyboard.press('Escape');
    await open.click();
    await expect(input).toHaveValue('换个话题');
    await expect(error).toHaveCount(0);
    await input.press('Enter');
    await expect(error).toBeVisible();
    await a.keyboard.press('Escape');
    await open.click();
    await expect(input).toHaveValue('换个话题');
    await input.press('Enter');
    await expect(input).toHaveValue('');
    expect(ids).toHaveLength(3);
    expect(ids[0]).not.toEqual(ids[1]);
    expect(ids[1]).toEqual(ids[2]);
    expect((await guest.ask('/messages/'+host.id)).messages).toHaveLength(1);
  });
});

test('logout clears every local draft for just the signed-in player',{tag:'@cross-browser'},async({browser})=>{
  await localParty(browser,async({a,host,guest})=>{
    const suffixes=['','/squad/lol','/search/cs2','/moment','/moment/restricted','/topic/lol','/appointment/cs2'];
    const keys=id=>suffixes.map(s=>'wasd-draft-'+id+s);
    const mine=keys(host.id),others=[...keys(guest.id),'wasd-draft-'+host.id+'-other/moment','another-app'];
    await a.evaluate(keys=>{for(const key of keys)sessionStorage.setItem(key,'local draft');},[...mine,...others]);
    await a.locator('.menu-toggle').click();
    await btn(a,'退出登录').click();
    await expect(a.locator('.topbar .sign')).toBeVisible();
    const remaining=await a.evaluate(()=>Object.keys(sessionStorage).filter(k=>sessionStorage.getItem(k)==='local draft').sort());
    expect(remaining).toEqual(others.sort());
  });
});
