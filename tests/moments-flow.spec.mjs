import {test,expect} from '@playwright/test';
import {btn,fits,localParty} from './duo-browser.mjs';
import baseline from '../worker/news-baseline.json' with {type:'json'};

test.use({browserName:'webkit'});
test.setTimeout(110000);
const community=p=>btn(p.locator('.top-inner nav'),'社区').click();
const feed=p=>p.locator('.stream-post').first();
const controls=p=>p.locator('.stream-bar');
const topic=p=>p.locator('.moment-editor');
const jump=(p,to)=>p.evaluate(hash=>location.hash='#/'+hash,to);
const images='delta.png naraka.png pubg.png idv.jpg honor.jpg peace.jpg itt.png dst.png dota2.png'.split(' ').map(n=>'src/assets/games/'+n);
const count=async(db,action)=>(await db.prepare('SELECT coalesce(sum(amount),0) AS n FROM community_counts WHERE action=?').bind(action).first()).n;

test('short posts, full editor drafts, 9-photo lightbox, explicit send and replayed responses remain independent',async({browser})=>{
  await localParty(browser,async({a,host,db})=>{
    await community(a);
    await btn(a.locator('.topbar'),'发帖').click();
    await a.locator('.write-sheet textarea').first().fill('长帖草稿先留着');
    await a.keyboard.press('Escape');
    await btn(a,'快速发动态').click();
    const editor=topic(a);
    await editor.locator('textarea').fill('今晚的精彩瞬间');
    await editor.locator('select').selectOption('cs2');
    await btn(editor,'话题').click();
    await editor.locator('input.field').fill('联机 #今晚');
    await editor.locator('input.field').press('Enter');
    expect((await host.ask('/posts')).posts).toHaveLength(0);
    await editor.locator('input[type=file]').setInputFiles(images);
    await expect(editor.locator('.photo-tile')).toHaveCount(9,{timeout:25000});
    await fits(a);
    await btn(a,'收起草稿').click();
    await btn(a.locator('.topbar'),'发帖').click();
    await expect(a.locator('.write-sheet textarea').first()).toHaveValue('长帖草稿先留着');
    await a.keyboard.press('Escape');
    await a.reload();
    await btn(a,'快速发动态').click();
    await expect(editor.locator('textarea')).toHaveValue('今晚的精彩瞬间');
    await expect(editor.locator('.photo-tile')).toHaveCount(9);
    await expect(editor.locator('select')).toHaveValue('cs2');
    await editor.locator('input.field').fill('一 二 三 四 五 六');
    await btn(editor,'发布动态').click();
    await expect(editor.getByRole('alert')).toContainText('5 个话题');
    await editor.locator('input.field').fill('联机 #今晚');
    await a.route('**/api/1/posts',async r=>{
      const request=r.request();
      if(request.method()!=='POST')return r.fallback();
      await host.ask('/posts',request.postDataJSON());
      await r.abort();
    },{times:1});
    await btn(editor,'发布动态').click();
    await expect(editor.getByRole('alert')).toBeVisible();
    await btn(editor,'发布动态').click();
    await expect(btn(controls(a),'最新')).toHaveAttribute('aria-pressed','true');
    await expect(feed(a)).toContainText('今晚的精彩瞬间');
    const rows=(await host.ask('/posts')).posts;
    expect(rows).toHaveLength(1);
    expect(rows[0].autoTitle).toBe(true);
    expect(rows[0].tags).toEqual(['联机','今晚']);
    expect(rows[0].images).toHaveLength(9);
    expect(await a.evaluate(k=>sessionStorage.getItem(k),'wasd-draft-'+host.id+'/moment')).toBeNull();
    await feed(a).locator('.post-gallery button').nth(2).click();
    await expect(a.locator('.photo-nav')).toContainText('3 / 9');
    await btn(a,'下一张').click();
    await expect(a.locator('.photo-nav')).toContainText('4 / 9');
    await a.keyboard.press('ArrowLeft');
    await expect(a.locator('.photo-nav')).toContainText('3 / 9');
    await a.keyboard.press('Escape');
    await expect(a.locator('.post-lightbox')).toHaveCount(0);
    await fits(a);
    expect(await count(db,'quick')).toBe(0);
  });
});

test('inline replies, like, save and native sharing update without leaving the stream or revealing drafts',async({browser})=>{
  await localParty(browser,async({a,b,host,guest,db})=>{
    await community(a);
    await btn(a,'快速发动态').click();
    await topic(a).locator('textarea').fill('最近有什么新地图？');
    await topic(a).locator('select').selectOption('valorant');
    await btn(a,'发布动态').click();
    await expect(feed(a)).toHaveCount(1);
    await community(b);
    const card=feed(b);
    await expect(card).toContainText('最近有什么新地图');
    await btn(card,'点赞').click();
    await expect(btn(card,'点赞')).toHaveAttribute('aria-pressed','true');
    await btn(card,'收藏').click();
    await expect(btn(card,'取消收藏')).toBeVisible();
    await btn(card,'评论').click();
    await card.locator('textarea').fill('我的回复草稿');
    await btn(card,'收起评论').click();
    await btn(card,'评论').click();
    await expect(card.locator('textarea')).toHaveValue('我的回复草稿');
    await card.locator('textarea').fill('我也想试！');
    await btn(card,'发送评论').click();
    await expect(btn(card,'评论')).toHaveText('1');
    await expect(card.locator('.inline-text')).toContainText('我也想试！');
    await btn(feed(a),'评论').click();
    await btn(feed(a),'回复').click();
    await feed(a).locator('textarea').fill('一起开黑');
    await btn(feed(a),'发送评论').click();
    await expect(btn(feed(a),'评论')).toHaveText('2');
    await expect(feed(a).locator('.inline-line').first()).toContainText('回复 夏日橘子汽水');
    await fits(a);
    await b.evaluate(()=>Object.defineProperty(navigator,'share',{configurable:true,value:async data=>{window.shared=data;}}));
    await btn(card,'分享动态').click();
    const {posts}=await guest.ask('/posts');
    const shared=await b.evaluate(()=>window.shared);
    expect(shared.url).toContain('#/post/'+encodeURIComponent(posts[0].id));
    expect(Object.keys(shared).sort()).toEqual(['title','url']);
    expect(b.url()).toContain('#/forum');
    await btn(card,'查看完整讨论').click();
    await expect(b.locator('.thread')).toContainText('一起开黑');
    await expect.poll(async()=>count(db,'comment')).toBe(2);
    for(const k of ['like','save','quick','share','open'])await expect.poll(async()=>count(db,k)).toBe(1);
  });
});

test('news is sourced, account-specific, dismissible and never injected into following, latest or searches',async({browser})=>{
  await localParty(browser,async({a,b,host,guest,visit,db})=>{
    const preference=(actor,choices,enabled)=>actor.ask('/forum/interests',{owner:actor.id,choices,revision:0,enabled},'PUT');
    const now=Date.now();
    for(const [game,age] of [['delta',1000],['ow2',2000],['dota2',3000],['pal',8*86400000]]){
      const items=[{...baseline[game][0],published:now-age}];
      await db.prepare('INSERT INTO news_cache(game,items,refreshed,retry) VALUES(?,?,?,?)')
        .bind(game,JSON.stringify(items),now,now+3600000).run();
    }
    await preference(host,{cs2:-1,pal:1},true);
    await preference(guest,{lol:1},false);
    await community(a);
    const shelf=a.locator('.stream-news'),first=shelf.locator('a').first();
    await expect(first).toContainText('幻兽帕鲁');
    await expect(first).toContainText('更新回顾');
    await expect(shelf.locator('.news-lead')).toHaveCount(1);
    await expect(shelf.locator('.news-brief')).toHaveCount(2);
    await expect(first).toHaveAttribute('href',/^https:\/\/store\.steampowered\.com\/news\/app\/1623730/);
    await expect(first).toHaveAttribute('rel','noopener noreferrer');
    await expect(first).toHaveAttribute('referrerpolicy','no-referrer');
    await expect(shelf).not.toContainText('CS2');
    // Wait on the stationary shelf. A fast flick through the stories should not count.
    await expect.poll(async()=>count(db,'news'),{timeout:10000}).toBeGreaterThan(0);
    await fits(a);
    await btn(a,'隐藏资讯').click();
    await expect(shelf).toHaveCount(0);
    await a.reload();
    await expect(a.locator('.feed-welcome')).toBeVisible();
    await expect(shelf).toHaveCount(0);
    await btn(a,'游戏资讯').click();
    const sheet=a.locator('.news-sheet');
    await expect(sheet.locator('option')).toHaveCount(25);
    for(const [game,article] of [
      ['genshin',/^https:\/\/genshin\.hoyoverse\.com\/zh-tw\/news\/detail\/\d+$/],
      ['fortnite',/^https:\/\/dev\.epicgames\.com\/documentation\/fortnite\/\d+-\d+-fortnite-ecosystem-updates-and-release-notes$/],
      ['honor',/^https:\/\/pvp\.qq\.com\/gicp\/news\/651\/\d+\.html$/],
      ['spatula',/^https:\/\/jcc\.qq\.com\/#\/news\/\d+$/],
      ['peace',/^https:\/\/gp\.qq\.com\/gicp\/news\/1134\/\d+\.html$/]
    ]){
      await sheet.locator('select').selectOption(game);
      await expect(sheet.locator('.news-row').first()).toHaveAttribute('href',article);
      await expect(sheet.locator('.news-row time')).toHaveCount(3);
      await expect(sheet.locator('.news-source a')).toHaveCount(1);
      await fits(a);
    }
    await sheet.locator('select').selectOption('cs2');
    await expect(sheet.locator('.news-row')).toHaveCount(3);
    await expect(sheet.locator('time').first()).toHaveText(/^\d{4}-\d{2}-\d{2}$/);
    await fits(a);
    await sheet.locator('.news-toggle').click();
    await a.keyboard.press('Escape');
    await expect(first).toBeVisible();
    await btn(controls(a),'最新').click();
    await expect(shelf).toHaveCount(0);
    await btn(controls(a),'关注').click();
    await expect(shelf).toHaveCount(0);
    await btn(controls(a),'为你推荐').click();
    await btn(controls(a),'探索社区').click();
    await a.locator('.forum-tools input[type=search]').fill('只搜玩家');
    await expect(shelf).toHaveCount(0);
    await community(b);
    await expect(b.locator('.news-lead')).toHaveAttribute('href',baseline.delta[0].url);
    await expect(b.locator('.stream-news')).not.toContainText('根据你的兴趣');
    const stranger=await visit({headers:{}},'forum',{},false);
    await expect(stranger.locator('.news-lead')).toHaveAttribute('href',baseline.delta[0].url);
    await expect(stranger.locator('.welcome-sky')).toHaveCount(0);
    await expect(stranger.locator('.welcome-hubs button')).toHaveCount(5);
    await expect(stranger.locator('.welcome-hubs [data-game=ow2]')).toHaveCount(0);
    await expect(stranger.locator('.stream-compose')).toHaveCount(0);
    await btn(stranger.locator('.topbar'),'发帖').click();
    await expect(stranger.locator('.auth-sheet')).toBeVisible();
    await expect(stranger.locator('[role=dialog]')).toBeVisible();
    await expect(stranger.locator('.moment-editor')).toHaveCount(0);
  });
});

test('a stream match carries the specific game, needs confirmation and reopens the existing search',async({browser})=>{
  await localParty(browser,async({b,host,db})=>{
    await host.ask('/posts',{gameName:'幻兽帕鲁',content:'有一起开荒的小伙伴吗？'});
    await community(b);
    await btn(feed(b),'同款随机匹配').click();
    await expect(b.locator('.duo-games [aria-pressed=true]')).toContainText('幻兽帕鲁');
    expect((await db.prepare('SELECT count(*) n FROM seats').first()).n).toBe(0);
    await b.locator('.duo-start .duo-primary').click();
    await expect(b.locator('.duo-wait')).toBeVisible();
    const sample=await db.prepare('SELECT sample,game,community FROM duo_samples').first();
    expect(sample.game).toBe('pal');expect(sample.community).toBe(1);
    await btn(b,'收起双排').click();
    await btn(feed(b),'返回匹配').click();
    await expect(b.locator('.duo-wait')).toBeVisible();
    expect((await db.prepare('SELECT sample FROM seats').first()).sample).toBe(sample.sample);
    await btn(b,'取消搜索').click();
    await expect.poll(async()=>count(db,'match')).toBe(1);
  });
});

test('a public squad can be joined inline only after a separate confirmation',async({browser})=>{
  await localParty(browser,async({a,b,host,guest})=>{
    await host.ask('/posts',{title:'一起排位',content:'今晚开一局。',gameName:'英雄联盟',type:'team'});
    await jump(a,'squads');
    await btn(a,'创建小队').click();
    await btn(a.locator('.sq-sheet'),'创建小队').click();
    await btn(a,'社区招募').click();
    await btn(a.locator('.recruit-picker'),'关联').click();
    await expect(btn(a,'查看招募帖')).toBeVisible();
    await community(b);
    await btn(feed(b),'查看招募').click();
    await expect(feed(b).locator('.recruit-entry')).toContainText('1/3');
    await btn(feed(b),'加入小队').click();
    await expect(b.locator('.recruit-sheet')).toContainText('游戏 ID');
    await fits(b);
    expect((await guest.ask('/updates')).squad).toBe(null);
    await b.keyboard.press('Escape');
    expect((await guest.ask('/updates')).squad).toBe(null);
    await btn(feed(b),'加入小队').click();
    await btn(b,'确认加入').click();
    await expect(b.locator('.sq-room')).toContainText('冬青');
    await expect(a.locator('.sq-room')).toContainText('夏日橘子汽水');
  });
});

test('direct follow and preview respect account boundaries, deletion and privacy changes',async({browser})=>{
  await localParty(browser,async({a,b,guest,host,player})=>{
    const {post}=await host.ask('/posts',{content:'长途跋涉后终于到达了目的地。',gameName:'我的世界'});
    const comments='/posts/'+encodeURIComponent(post.id)+'/comments';
    const other=await player('云朵');
    await other.ask(comments,{content:'只有被屏蔽的玩家看不见这条'});
    await other.ask('/blocks',{peer:guest.id});
    const {comment}=await host.ask(comments,{content:'沿着河边向前走'});
    await community(b);
    const card=feed(b);
    await expect(card.locator('.moment-preview')).toContainText('沿着河边向前走');
    await expect(card).not.toContainText('只有被屏蔽');
    await expect(btn(card,'评论')).toHaveText('1');
    await fits(b);
    await btn(card,'展开评论').click();
    await expect(card.locator('.inline-text')).toHaveCount(1);
    await btn(card,'回复').click();
    await card.locator('textarea').fill('收到了');
    await host.ask('/comments/'+encodeURIComponent(comment.id),null,'DELETE');
    await btn(card,'发送评论').click();
    await expect(card.getByRole('alert')).toContainText('已不可用');
    await expect(card.locator('textarea')).toHaveValue('收到了');
    await btn(card,'收起评论').click();
    await btn(card,'关注 冬青').click();
    await expect(btn(card,'关注 冬青')).toHaveCount(0);
    await expect(card.locator('.moment-preview')).toHaveCount(0);
    await btn(controls(b),'关注').click();
    await expect(card).toContainText('长途跋涉');
    expect((await guest.ask('/connections/'+host.id)).following).toBe(true);
    await guest.ask('/connections/'+host.id,null,'DELETE');
    await host.ask('/privacy',{allowFollows:false},'PUT');
    await btn(controls(b),'为你推荐').click();
    await expect(card).toContainText('长途跋涉');
    await expect(btn(card,'关注 冬青')).toHaveCount(0);
    await community(a);
    await expect(btn(feed(a),'关注 冬青')).toHaveCount(0);
  },{alreadyFriends:false});
});

test('the next user selection wins over previous guide, emoji and poll edits before the next paint',async({browser})=>{
  await localParty(browser,async({a})=>{
    await jump(a,'forum/guide');
    await expect(a.locator('.forum-tools')).toBeVisible();
    await btn(a.locator('.topbar'),'发帖').click();
    const sheet=a.locator('.write-sheet');
    await expect(btn(sheet,'使用攻略模板')).toBeVisible();
    const result=await sheet.evaluate(async root=>{
      const click=label=>[...root.querySelectorAll('button')].find(b=>
        b.getAttribute('aria-label')===label||b.textContent.trim()===label).click();
      const text=root.querySelector('.writing textarea');
      const read=async label=>{
        click(label);
        await Promise.resolve();
        text.focus();text.select();
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
        return !!text.value&&text.selectionStart===0&&text.selectionEnd===text.value.length&&document.activeElement===text;
      };
      const template=await read('使用攻略模板');
      click('表情');await Promise.resolve();
      const emoji=await read('🎮');
      const poll=await read('发投票');
      return {template,emoji,poll};
    });
    expect(result).toEqual({template:true,emoji:true,poll:true});
  });
});

test('news replaces a cold snapshot without a second click and cancels checks when changing games',async({browser})=>{
  await localParty(browser,async({a})=>{
    await community(a);
    await btn(a,'游戏资讯').click();
    const sheet=a.locator('.news-sheet');
    const reads={genshin:0,peace:0};
    await a.route('**/api/1/forum/news?game=*',async route=>{
      const game=new URL(route.request().url()).searchParams.get('game');
      if(!Object.hasOwn(reads,game))return route.fallback();
      const updating=++reads[game]===1;
      const url=game==='genshin'?'https://genshin.hoyoverse.com/zh-tw/news/detail/168522':'https://gp.qq.com/gicp/news/1134/18985095.html';
      const items=[{url,title:updating?'已有快讯':'原神新增快讯',published:Date.UTC(2026,11,28,16,5)}];
      await route.fulfill({json:{directory:[{game,label:'Official',url,utcOffset:8,automatic:true}],
        channels:[{game,items,archived:updating,refreshed:updating?0:Date.now()}],asOf:Date.UTC(2026,11,29),personalized:false,updating,nextCheckMs:10800000}});
    });
    await sheet.locator('select').selectOption('peace');
    await expect(sheet.locator('.news-row')).toContainText('已有快讯');
    await sheet.locator('select').selectOption('genshin');
    await expect(sheet.locator('.news-row')).toHaveAttribute('href',/genshin\.hoyoverse/);
    await expect(sheet.locator('.news-row em')).toHaveText('上次收录');
    await expect(sheet.locator('.news-row')).toContainText('原神新增快讯',{timeout:9000});
    await expect(sheet.locator('.news-row time')).toHaveText('2026-12-29');
    await expect(sheet.locator('.news-row em')).toHaveCount(0);
    expect(reads).toEqual({genshin:2,peace:1});
  });
});
