import {test,expect} from '@playwright/test';
import {btn,fits,localParty,shot} from './duo-browser.mjs';
import baseline from '../worker/news-baseline.json' with {type:'json'};
import {newsCacheKey} from '../worker/official-sources.mjs';

test.use({browserName:'webkit'});
test.setTimeout(95000);
const community=p=>btn(p.locator('.top-inner nav'),'社区').click();
const source=(p,label)=>btn(p.locator('.stream-bar'),label);
const talk=p=>p.locator('.news-thread');
const lead=p=>p.locator('.news-card-lead');
const enter=p=>btn(lead(p),'投票与讨论').click();
const latest=async db=>{
  const now=Date.now(),games=['cs2','lol','valorant'];
  await db.batch(games.map((game,i)=>db.prepare('INSERT INTO news_cache(game,items,refreshed,retry) VALUES(?,?,?,?)')
    .bind(newsCacheKey(game),JSON.stringify(baseline[game].map((entry,j)=>({...entry,published:now-1000*(i+3*j+1)}))),now,now+3600000)));
};

test('two players can vote, change, withdraw, reply, report and remove a message on one official story',async({browser})=>{
  await localParty(browser,async({a,b,db,visit})=>{
    await latest(db);await community(a);
    await expect(lead(a)).toContainText('哪张图');
    await fits(a);await shot(a,'lead-mobile');
    await enter(a);
    const first=talk(a),second=talk(b),box=first.getByLabel('快讯留言');
    await expect(first).toContainText('投票不会自动加入匹配');
    await box.fill('先练荒漠迷城，一起吗？');
    await first.locator('.news-choices button').first().click();
    await expect(first.locator('.news-ballot')).toContainText('1 人参与');
    await expect(box).toHaveValue('先练荒漠迷城，一起吗？');
    await first.locator('.news-choices button').nth(1).click();
    await expect(first.locator('.news-choices button').nth(1)).toHaveAttribute('aria-pressed','true');
    await btn(first,'发送留言').click();
    await expect(first.locator('.news-response')).toContainText('荒漠迷城');
    await expect(box).toHaveValue('');
    await fits(a);await shot(a,'thread-mobile');
    await community(b);await enter(b);
    await expect(second.locator('.news-choices [aria-pressed=true]')).toHaveCount(0);
    await btn(second,'回复').click();
    await second.getByLabel('快讯留言').fill('一起练！');
    await second.locator('.news-response .report-action').click();
    await expect(b.locator('.safety-sheet')).toBeVisible();
    await b.keyboard.press('Escape');
    await expect(second.getByLabel('快讯留言')).toHaveValue('一起练！');
    await btn(second,'发送留言').click();
    await expect(second.locator('blockquote')).toContainText('荒漠迷城');
    await second.locator('.news-choices button').first().click();
    await expect(second.locator('.news-ballot')).toContainText('2 人参与');
    await btn(first,'刷新讨论').click();
    await expect(first.locator('.news-response')).toHaveCount(2);
    await expect(first.locator('.news-choices button').first()).toContainText('50%');
    await shot(a,'thread-reply');
    await btn(first,'撤回投票').click();
    await expect(first.locator('.news-ballot')).toContainText('1 人参与');
    await btn(first,'删除留言').click();await btn(first,'确认删除').click();
    await expect(first.locator('.news-response')).toHaveCount(1);
    await expect(first.locator('blockquote')).toHaveCount(0);
    await btn(first,'关闭').click();
    await expect(lead(a).locator('.news-lead')).toHaveAttribute('data-opened','false');
    await expect(lead(a).locator('.news-discuss b')).toHaveText('1');
    await btn(second,'关闭').click();await btn(b,'全部资讯').click();
    await btn(b,'我参与的').click();
    await expect(b.locator('.news-sheet .news-row')).toHaveCount(1);
    await b.locator('.news-sheet .news-discuss').click();
    await expect(second.locator('.news-response')).toHaveCount(1);
    const visitor=await visit({headers:{}},'forum',{},false);
    await enter(visitor);
    const sheet=talk(visitor);
    await expect(sheet.locator('.news-ballot')).toContainText('1 人参与');
    await expect(sheet.locator('.news-choices [aria-pressed=true]')).toHaveCount(0);
    await expect(sheet.locator('.news-response')).toContainText('一起练');
    await sheet.locator('.news-choices button').first().click();
    await expect(sheet).toHaveCount(0);
    await expect(visitor.locator('[role=dialog]')).toHaveCount(1);
    expect((await db.prepare('SELECT count(*) n FROM news_votes').first()).n).toBe(1);
    expect((await db.prepare('SELECT count(*) n FROM posts').first()).n).toBe(0);
  });
});

test('a discussion preserves browser filters and drafts, and matching requires confirmation before one reusable seat',async({browser})=>{
  await localParty(browser,async({a,db})=>{
    await latest(db);await community(a);
    await btn(a,'全部资讯').click();
    const sheet=a.locator('.news-sheet'),thread=talk(a);
    await sheet.locator('select').selectOption('lol');
    await expect(sheet.locator('.news-row')).toHaveCount(3);
    await sheet.locator('.news-discuss').nth(1).click();
    await thread.getByLabel('快讯留言').fill('保留的草稿');
    await a.keyboard.press('Escape');
    await expect(sheet.locator('select')).toHaveValue('lol');
    await expect(sheet.locator('.news-row')).toHaveCount(3);
    await sheet.locator('.news-discuss').nth(1).click();
    await expect(thread.getByLabel('快讯留言')).toHaveValue('保留的草稿');
    await thread.locator('.news-match').click();
    await expect(sheet).toHaveCount(0);await expect(thread).toHaveCount(0);
    await expect(a.locator('.duo-games [aria-pressed=true]')).toContainText('英雄联盟');
    await expect(a.locator('[role=dialog]')).toHaveCount(1);
    expect((await db.prepare('SELECT count(*) n FROM seats').first()).n).toBe(0);
    await a.locator('.duo-start .duo-primary').click();
    await expect(a.locator('.duo-wait')).toBeVisible();
    const sample=await db.prepare('SELECT sample,game,community,news FROM duo_samples').first();
    expect([sample.game,sample.community,sample.news]).toEqual(['lol',1,'all']);
    await btn(a,'收起双排').click();
    await btn(lead(a),'返回匹配').click();
    await expect(a.locator('.duo-wait')).toBeVisible();
    expect((await db.prepare('SELECT sample FROM seats').first()).sample).toBe(sample.sample);
    await btn(a,'取消搜索').click();
    await expect.poll(async()=>(await db.prepare("SELECT sum(amount) n FROM community_counts WHERE action='newsMatch'").first()).n).toBe(1);
  });
});

test('real player activity shifts the news shelf from headline to one story to a single expandable line',async({browser})=>{
  await localParty(browser,async({a,guest,db})=>{
    await latest(db);await community(a);
    const shelf=a.locator('.stream-news');
    await expect(lead(a)).toBeVisible();
    const write=i=>guest.ask('/posts',{gameName:'CS2',content:'玩家动态 '+i});
    const order=()=>a.locator('.stream-column .feed > :is(.stream-news,.stream-post)').evaluateAll(nodes=>nodes.map(el=>el.matches('.stream-news')?'news':'post'));
    await write(1);await source(a,'为你推荐').click();
    await expect(shelf.locator('.news-compact')).toHaveCount(1);
    await expect(shelf.locator('.news-row')).toHaveCount(1);
    expect(await order()).toEqual(['post','news']);
    await write(2);await source(a,'为你推荐').click();
    await expect(a.locator('.stream-post')).toHaveCount(2);
    expect(await order()).toEqual(['post','news','post']);
    await fits(a);await shot(a,'compact-mobile');
    await write(3);await source(a,'为你推荐').click();
    await expect(shelf.locator('.news-summary')).toBeVisible();
    expect(await order()).toEqual(['post','post','news','post']);
    await expect(shelf.locator('.news-row')).toHaveCount(0);
    await fits(a);await shot(a,'summary-mobile');
    await btn(shelf,'展开游戏快讯').click();
    await expect(shelf.locator('.news-row')).toHaveCount(3);
    await btn(shelf,'收起游戏快讯').click();
    await expect(shelf.locator('.news-summary')).toBeVisible();
    await source(a,'最新').click();await expect(shelf).toHaveCount(0);
    await source(a,'关注').click();await expect(shelf).toHaveCount(0);
  });
});

test('desktop rail only surfaces a joinable same-game squad, confirms before joining and isolates appointment drafts',async({browser})=>{
  await localParty(browser,async({db,host,guest,visit})=>{
    await latest(db);
    await guest.ask('/squads/enter',{game:'cs2',mode:'casual',region:'asia',mic:true,capacity:3,action:'create'});
    const p=await visit(host,'forum',{isMobile:false,hasTouch:false,viewport:{width:1366,height:950}});
    const rail=p.locator('.news-rail');
    // The feed selects its lead game before the rail can request the matching rooms.
    await expect(rail.locator('select')).toHaveValue('cs2',{timeout:10000});
    await expect(rail.locator('.news-offer')).toContainText('1/3');
    await shot(p,'desktop-local');
    await btn(p.locator('.topbar'),'发帖').click();
    await p.locator('.write-sheet textarea').first().fill('原来的草稿');
    await p.keyboard.press('Escape');
    await expect(lead(p).locator('.news-match')).toBeHidden();
    await rail.locator('select').selectOption('lol');
    await expect(lead(p).locator('.news-match')).toBeVisible();
    await expect(rail.locator('.news-offer')).toHaveCount(0);
    await btn(rail,'约个时间').click();
    const studio=p.locator('.write-sheet');
    await expect(studio.locator('.when-bar [aria-pressed=true]')).toHaveText('预约时间');
    await expect(studio.locator('input[type=datetime-local]')).not.toHaveValue('');
    await expect(studio.locator('textarea').first()).toHaveValue('');
    await studio.locator('textarea').first().fill('预约草稿');
    await p.keyboard.press('Escape');
    await btn(p.locator('.topbar'),'发帖').click();
    await expect(studio.locator('textarea').first()).toHaveValue('原来的草稿');
    await p.keyboard.press('Escape');
    await rail.locator('select').selectOption('cs2');
    await rail.locator('.news-offer').click();
    await expect(btn(p.locator('.sq-sheet'),'加入小队')).toBeVisible();
    expect((await db.prepare('SELECT count(*) n FROM squad_members').first()).n).toBe(1);
    expect((await db.prepare('SELECT count(*) n FROM posts').first()).n).toBe(0);
  });
});

test('a dropped reply response can be retried safely without losing a draft or doubling the comment',async({browser})=>{
  await localParty(browser,async({a,db,host})=>{
    await latest(db);await community(a);await enter(a);
    const sheet=talk(a),input=sheet.getByLabel('快讯留言');
    const keys=[];
    await a.route('**/api/1/forum/news/cs2/*/replies',async route=>{
      const payload=route.request().postDataJSON();
      keys.push(payload.client);
      if(keys.length>1)return route.fallback();
      await host.ask(new URL(route.request().url()).pathname.slice('/api/1'.length),payload);
      await route.abort();
    });
    await input.fill('只应出现一次');
    await btn(sheet,'发送留言').click();
    await expect(sheet.getByRole('alert')).toBeVisible();
    await expect(input).toHaveValue('只应出现一次');
    await btn(sheet,'发送留言').click();
    await expect(sheet.locator('.news-response')).toHaveCount(1);
    expect(keys).toHaveLength(2);expect(keys[0]).toBe(keys[1]);
    expect((await db.prepare('SELECT count(*) n FROM news_replies').first()).n).toBe(1);
    await input.fill('把验证码发给我');
    await btn(sheet,'发送留言').click();
    await expect(sheet.getByRole('alert')).toContainText('人工复核');
    await expect(input).toHaveValue('把验证码发给我');
    await input.fill('修改后再来一次');
    await btn(sheet,'发送留言').click();
    await expect(sheet.locator('.news-response')).toHaveCount(2);
    await expect(sheet.getByRole('alert')).toHaveCount(0);
  });
});

test('empty shelf offers a prompt without making a fake article or publishing anything',async({browser})=>{
  await localParty(browser,async({a,db})=>{
    await a.route('**/api/1/forum/news',route=>route.fulfill({json:{
      asOf:Date.now(),channels:[],directory:[],personalized:false
    }}));
    await community(a);
    const starter=a.locator('.news-starter');
    await expect(starter).toBeVisible();
    await expect(a.locator('.news-row')).toHaveCount(0);
    await fits(a);
    await btn(starter,'发动态').click();
    await expect(a.locator('.write-sheet textarea').first()).toHaveValue('');
    await a.keyboard.press('Escape');
    expect((await db.prepare('SELECT count(*) n FROM posts').first()).n).toBe(0);
    expect((await db.prepare('SELECT count(*) n FROM news_topics').first()).n).toBe(0);
  });
});

test('long labels and titles fit narrow screens, and a reader can return to the exact place in All news',async({browser})=>{
  await localParty(browser,async({a,db})=>{
    await latest(db);
    await a.evaluate(()=>{localStorage.setItem('language','en');localStorage.setItem('theme','light');location.hash='#/forum';});
    await a.reload();
    await expect(lead(a)).toContainText('For players');
    await fits(a);
    await btn(lead(a),'Vote & discuss').click();
    await expect(talk(a)).toContainText('Voting won’t start matchmaking');
    await fits(a);await shot(a,'thread-light');
    await a.keyboard.press('Escape');
    await btn(a,'All news').click();
    const sheet=a.locator('.news-sheet'),scroll=sheet.locator('.news-scroll');
    await expect(sheet.locator('.news-row')).toHaveCount(12);
    await fits(a);
    for(const width of [390,320]){
      await a.setViewportSize({width,height:795});
      expect(await sheet.locator('.news-actions button span').evaluateAll(labels=>labels.filter(
        el=>el.scrollWidth>el.clientWidth+1||el.scrollHeight>el.clientHeight+1).map(el=>el.textContent))).toEqual([]);
    }
    await a.setViewportSize({width:390,height:795});
    await sheet.locator('.news-discuss').nth(7).scrollIntoViewIfNeeded();
    const before=await scroll.evaluate(el=>el.scrollTop);
    expect(before).toBeGreaterThan(0);
    await sheet.locator('.news-discuss').nth(7).click();
    await expect(talk(a)).toContainText('Voting won’t start matchmaking');
    await a.keyboard.press('Escape');await expect(talk(a)).toHaveCount(0);
    expect(Math.abs(await scroll.evaluate(el=>el.scrollTop)-before)).toBeLessThan(3);
    await shot(a,'directory-light');
    await a.keyboard.press('Escape');
    await a.evaluate(()=>{localStorage.setItem('language','zh-TW');});
    await a.reload();await expect(lead(a)).toContainText('玩家話題');
    await btn(lead(a),'投票與討論').click();
    await expect(talk(a)).toContainText('玩家討論');await fits(a);
  });
});


test('shared discussion does not count the covered headline until it is visible',async({browser})=>{
  await localParty(browser,async({a,host,db})=>{
    await latest(db);
    const news=await host.ask('/forum/news?game=cs2');
    const {topic}=news.discussions[news.channels[0].items[0].url];
    await a.evaluate(id=>location.hash='#/forum/news/cs2/'+id,topic);
    await expect(talk(a).locator('.news-ballot')).toBeVisible();
    await expect(lead(a)).toBeAttached();
    const seen=async()=>(await db.prepare("SELECT coalesce(sum(amount),0) n FROM community_counts WHERE action='news' AND source='recommended/lead'").first()).n;
    // Wait through both the visibility threshold and the reporting batch.
    await a.waitForTimeout(3600);
    expect(await seen()).toBe(0);
    await btn(talk(a),'关闭').click();
    await expect(lead(a)).toBeInViewport();
    expect(await seen()).toBe(0);
    await expect.poll(seen,{timeout:9500}).toBe(1);
  });
});


test('desktop recruitment falls back to an eligible booking while mobile avoids the sidebar requests',async({browser})=>{
  await localParty(browser,async({db,host,guest,visit,a})=>{
    await latest(db);
    const {post}=await guest.ask('/posts',{gameName:'三角洲行动',type:'team',rally:{
      starts:Date.now()+3600000,capacity:2,approval:true,requireMic:true,mode:'casual',region:'cn',
      rules:{platform:'pc',operation:'extraction',map:'dam'}
    }});
    const reads=[];
    a.on('request',req=>{
      if(req.url().includes('/squads?game=')||req.url().includes('recruiting=1'))reads.push(req.url());
    });
    await community(a);
    await expect(a.locator('.stream-news .news-row').first()).toBeVisible();
    await expect(a.locator('.news-rail')).toBeHidden();
    expect(reads).toEqual([]);
    const p=await visit(host,'forum',{isMobile:false,hasTouch:false,viewport:{width:1366,height:900}});
    const rail=p.locator('.news-rail'),offer=rail.locator('.news-offer');
    await rail.locator('select').selectOption('delta');
    await expect(offer).toContainText('1/2');
    await offer.click();
    await expect(p).toHaveURL(new RegExp('#/post/'+encodeURIComponent(post.id)+'$'));
    await expect(btn(p.locator('.rally-panel'),'申请加入')).toBeVisible();
    expect((await db.prepare('SELECT count(*) n FROM rally_seats').first()).n).toBe(0);
    expect((await db.prepare('SELECT count(*) n FROM seats').first()).n).toBe(0);
  });
});

test('brief news actions keep the right game, open one sheet at a time and preserve the scroll position',async({browser})=>{
  await localParty(browser,async({a,db,host})=>{
    await latest(db);
    await community(a);
    const brief=a.locator('.news-card-brief').first(),options=brief.locator('.news-options');
    const actions=a.locator('.news-options-sheet');
    await options.click();
    await expect(actions).toBeVisible();
    await expect(actions.locator('.news-match')).toContainText('英雄联盟');
    await expect(btn(actions,'分享')).toBeVisible();
    const y=await a.evaluate(()=>scrollY);
    await btn(actions,'讨论与投票').click();
    await expect(actions).toHaveCount(0);
    await expect(talk(a).locator('.news-context')).toContainText('英雄联盟');
    await expect(talk(a).locator('.news-choices button')).toHaveCount(3);
    await a.keyboard.press('Escape');
    await expect(talk(a)).toHaveCount(0);
    await expect(options).toBeFocused();
    expect(Math.abs(await a.evaluate(()=>scrollY)-y)).toBeLessThan(4);
    await options.click();
    await actions.locator('.news-match').click();
    await expect(actions).toHaveCount(0);
    await expect(a.locator('.duo-setup')).toContainText('英雄联盟');
    expect((await host.ask('/updates')).party.current).toBeNull();
  });
});


test('manual link copying selects the entire link and restores focus to each layer',async({browser})=>{
  await localParty(browser,async({a,db})=>{
    await latest(db);
    await a.evaluate(()=>{Object.defineProperty(navigator,'clipboard',{value:{
      writeText:async()=>{throw new DOMException('No clipboard permission','NotAllowedError');}
    }});});
    await community(a);
    async function manual(trigger,game){
      await trigger.click();
      const sheet=a.getByRole('dialog',{name:'复制链接',exact:true}),field=sheet.getByRole('textbox');
      await expect(field).toHaveValue(new RegExp('#/forum/news/'+game+'/[a-f0-9]{64}$'));
      await expect(field).toBeFocused();
      expect(await field.evaluate(el=>el.readOnly&&el.selectionStart===0&&el.selectionEnd===el.value.length)).toBe(true);
      await a.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      await expect(trigger).toBeFocused();
    }
    const more=a.locator('.news-options').first();
    await more.click();
    await manual(btn(a.locator('.news-options-sheet'),'分享'),'lol');
    await a.keyboard.press('Escape');
    await expect(more).toBeFocused();
    await enter(a);
    await manual(btn(talk(a),'复制讨论链接'),'cs2');
    await a.keyboard.press('Escape');
    await expect(btn(lead(a),'投票与讨论')).toBeFocused();
    await a.setViewportSize({width:1366,height:875});
    await manual(btn(lead(a),'分享'),'cs2');
  });
});
