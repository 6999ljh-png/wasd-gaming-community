import {test,expect,chromium} from '@playwright/test';
import {btn,fits,localParty,shot} from './duo-browser.mjs';

test.use({browserName:'webkit'});
test.setTimeout(120000);
const jump=(p,to)=>p.evaluate(hash=>location.hash='#/'+hash,to);
const write=async p=>{
  await p.locator('button.publish').click();
  const s=p.locator('.write-sheet');
  await expect(s).toBeVisible();return s;
};
const goPost=async(from,to)=>{
  await expect(from).toHaveURL(/#\/post\//);
  await jump(to,new URL(from.url()).hash.slice(2));
  await expect(to.locator('.full-story')).toBeVisible();
};
const choice=(p,i)=>p.locator('.poll-panel .poll-option').nth(i);
const reply=(p,n)=>p.locator('.thread .reply').nth(n);
test('phone users compose, save, preview, vote, change and close a multi-select poll',async({browser})=>{
  await localParty(browser,async({a,b,host,guest})=>{
    await jump(a,'forum');
    const s=await write(a);
    await btn(s,'发投票').click();
    await s.locator('.game-line select').selectOption('stardew');
    await s.getByLabel('投票问题').fill('周末开新档，你想一起做什么？');
    await s.getByLabel('选项 1',{exact:true}).fill('赶集种田，攒钱扩建');
    await s.getByLabel('选项 2',{exact:true}).fill('进矿洞收集矿石');
    await btn(s,'添加选项').click();
    await s.getByLabel('选项 3',{exact:true}).fill('海边钓鱼，修复社区中心');
    await s.getByLabel('多选').check();await s.getByLabel('投票时长').selectOption('72');
    await fits(a);await s.locator('.studio-main').evaluate(el=>el.scrollTo(0,0));await shot(a,'poll-compose');
    await btn(s,'存草稿').click();
    await expect(s.locator('.saved-note')).toContainText('已存到账号');
    expect((await host.ask('/drafts')).drafts[0].value.poll.options.length).toBe(3);
    await btn(s,'预览').click();
    await expect(s.locator('.studio-preview .poll-option')).toHaveCount(3);
    await btn(s,'发布').click();
    await goPost(a,b);
    await expect(choice(b,0)).toBeEnabled();
    await choice(b,0).click();await choice(b,2).click();await btn(b,'提交投票').click();
    await expect(choice(b,2)).toContainText('100%');
    await btn(b,'改投').click();await choice(b,0).click();await btn(b,'提交投票').click();
    await expect(choice(b,0)).toContainText('0%');
    await btn(b,'撤回投票').click();
    await expect(b.locator('.poll-panel header')).toContainText('0 人参与');
    await choice(b,1).click();await btn(b,'提交投票').click();
    await expect(choice(b,1)).toContainText('100%');
    await choice(a,0).click();await choice(a,1).click();await btn(a,'提交投票').click();
    await expect(choice(a,0)).toContainText('50%');
    await fits(a);await a.locator('.poll-panel').evaluate(e=>e.scrollIntoView({block:'center'}));await shot(a,'poll-votes');
    await btn(a,'提前结束').click();await btn(a,'确认结束').click();
    await expect(a.locator('.poll-panel footer')).toContainText('投票已结束');
    await btn(b,'刷新投票').click();
    await expect(b.locator('.poll-panel footer')).toContainText('投票已结束');
    await expect(btn(b,'改投')).toHaveCount(0);
    expect((await guest.ask('/posts?media=voting')).posts).toHaveLength(0);
  });
});

test('poll is a single post mode, restores choices on tab switches and never starts a team',async({browser})=>{
  await localParty(browser,async({a,b,host})=>{
    const s=await write(a),tabs=s.locator('.studio-types');
    const active=tabs.locator('[aria-pressed=true]');
    await btn(tabs,'找搭子').click();
    await expect(btn(s,'发布并开队')).toBeVisible();
    await btn(tabs,'发投票').click();
    await expect(active).toHaveText(['发投票']);
    await expect(s.locator('.rally-plan')).toHaveCount(0);
    await expect(btn(s,'发布并开队')).toHaveCount(0);
    await s.getByLabel('投票问题').fill('周末哪天开黑？');
    await s.getByLabel('选项 1',{exact:true}).fill('周六');
    await s.getByLabel('选项 2',{exact:true}).fill('周日');
    await s.getByLabel('投票时长').selectOption('6');
    for(const label of ['发动态','找搭子','晒高光','写攻略']){
      await btn(tabs,label).click();
      await expect(active).toHaveText([label]);
      await expect(s.locator('.poll-build')).toHaveCount(0);
      await expect(s.locator('.rally-plan')).toHaveCount(label==='找搭子'?1:0);
      await btn(tabs,'发投票').click();
      await expect(active).toHaveText(['发投票']);
      await expect(s.getByLabel('投票问题')).toHaveValue('周末哪天开黑？');
      await expect(s.getByLabel('投票时长')).toHaveValue('6');
      await expect(btn(s,'发布')).toBeEnabled();
    }
    await btn(s,'预览').click();
    await expect(s.locator('.studio-preview .poll-option')).toHaveCount(2);
    await expect(s.locator('.studio-preview .plan-summary')).toHaveCount(0);
    await btn(s,'发布').click();
    await goPost(a,b);
    await expect(b.locator('.poll-panel')).toContainText('周末哪天开黑？');
    const {posts}=await host.ask('/posts?media=poll');
    expect(posts).toHaveLength(1);
    expect(posts[0].type).toBe('discussion');
    expect(posts[0].poll.hours).toBe(6);
    expect(posts[0].rally).toBeFalsy();
    await expect(b.locator('.rally-panel')).toHaveCount(0);
  });
});

test('editing poll text with Enter cannot publish, and switching to an ordinary post omits the poll',async({browser})=>{
  await localParty(browser,async({a,host})=>{
    const s=await write(a);
    const posted=[];
    a.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname==='/api/1/posts')posted.push(r.postDataJSON())});
    await btn(s,'发投票').click();
    const question=s.getByLabel('投票问题'),one=s.getByLabel('选项 1',{exact:true}),two=s.getByLabel('选项 2',{exact:true});
    await question.fill('队伍分工');
    await question.press('Enter');await expect(one).toBeFocused();
    await one.fill('做饭');await one.press('Enter');await expect(two).toBeFocused();
    await two.fill('切菜');await two.press('Enter');
    await btn(s,'发动态').click();
    await expect(s.locator('.poll-build')).toHaveCount(0);
    await s.getByLabel('正文',{exact:true}).fill('今晚一起练习分工。');
    await btn(s,'预览').click();
    await expect(s.locator('.studio-preview .poll-panel')).toHaveCount(0);
    expect(posted).toHaveLength(0);
    await btn(s,'发布').click();
    await expect(a).toHaveURL(/#\/post\//);
    expect(posted).toHaveLength(1);
    expect(posted[0].poll).toBeUndefined();
    expect((await host.ask('/posts?media=poll')).posts).toHaveLength(0);
  });
});

test('poll can be removed explicitly and must not reappear in a saved post or a new draft',async({browser})=>{
  await localParty(browser,async({a,host})=>{
    const s=await write(a);
    await btn(s,'发投票').click();
    await s.getByLabel('投票问题').fill('只留在这篇的投票');
    await btn(s,'预览').click();
    await expect(s.getByRole('alert')).toContainText('选项');
    await btn(s,'发动态').click();
    await expect(s.getByRole('alert')).toHaveCount(0);
    await s.getByLabel('正文',{exact:true}).fill('只保存动态');
    await btn(s,'存草稿').click();
    await expect(s.locator('.saved-note')).toContainText('已存到账号');
    expect((await host.ask('/drafts')).drafts[0].value.poll).toBeUndefined();
    await btn(s,'草稿箱').click();
    await btn(a,'写新帖').click();
    await btn(s,'发投票').click();
    await expect(s.getByLabel('投票问题')).toHaveValue('');
    await s.getByLabel('投票问题').fill('清除之前的选项');
    await btn(s,'发动态').click();await btn(s,'发投票').click();
    await btn(s,'移除投票').click();
    await expect(btn(s,'发动态')).toHaveAttribute('aria-pressed','true');
    await btn(s,'发投票').click();
    await expect(s.getByLabel('投票问题')).toHaveValue('');
  });
});

test('legacy combined poll drafts open without an automatic squad or guide requirement',async({browser})=>{
  await localParty(browser,async({a,host})=>{
    const poll={question:'请选择分路',options:['中路','下路'],multiple:false,hours:24};
    const plan={capacity:2,requireMic:false,approval:false,rules:{},mode:'casual',region:'any',starts:null,mic:false};
    await host.ask('/drafts',{draft:{type:'team',game:'lol',poll,plan}});
    await a.evaluate(({id,poll})=>sessionStorage.setItem('wasd-draft-'+id,JSON.stringify({
      type:'guide',images:[],poll:{...poll,question:'攻略里的旧投票'}
    })),{id:host.id,poll});
    const s=await write(a);
    await expect(s.locator('.studio-types [aria-pressed=true]')).toHaveText(['发投票']);
    await expect(s.getByLabel('投票问题')).toHaveValue('攻略里的旧投票');
    await expect(btn(s,'发布')).toBeEnabled();
    await btn(s,'草稿箱').click();
    await a.locator('.draft-row').getByText(poll.question).click();
    await expect(a.getByText('放弃当前未保存的内容？')).toBeVisible();
    await btn(a,'确认').click();
    await expect(s.locator('.studio-types [aria-pressed=true]')).toHaveText(['发投票']);
    await expect(s.locator('.rally-plan')).toHaveCount(0);
    await expect(s.getByLabel('投票问题')).toHaveValue(poll.question);
    await expect(btn(s,'发布')).toBeEnabled();
    await btn(s,'存草稿').click();
    await expect(s.locator('.saved-note')).toContainText('已存到账号');
    const {value}= (await host.ask('/drafts')).drafts[0];
    expect(value.type).toBe('discussion');expect(value.plan).toBeUndefined();
    expect(value.poll).toEqual(poll);
  });
});

test('desktop poll content scrolls without covering draft, preview or publish actions',async()=>{
  const browser=await chromium.launch({executablePath:process.env.WASD_CHROMIUM});
  try{
    await localParty(browser,async({visit,host})=>{
      const p=await visit(host,'forum',{isMobile:false,hasTouch:false,viewport:{width:1280,height:760}});
      const s=await write(p),main=s.locator('.studio-main');
      const blocked=()=>s.locator('.studio-send button').evaluateAll(buttons=>buttons.filter(button=>{
        const box=button.getBoundingClientRect();
        return !button.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2));
      }).map(button=>button.textContent));
      await btn(s,'发投票').click();
      await s.getByLabel('投票问题').fill('哪张地图适合练习？');
      await s.getByLabel('选项 1',{exact:true}).fill('海岛');
      await s.getByLabel('选项 2',{exact:true}).fill('沙漠');
      expect(await blocked()).toEqual([]);
      await btn(s,'表情').click();await btn(s,'🎮').click();
      await btn(s,'视频链接').click();
      await s.getByLabel('视频地址').fill('https://example.org/maps');
      await s.locator('.photo-editor input[type=file]').setInputFiles('src/assets/games/cook.png');
      await expect(s.locator('.photo-select img')).toHaveCount(1);
      expect(await main.evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollTop})).toBeGreaterThan(0);
      await expect(s.locator('.photo-select')).toBeInViewport();
      expect(await blocked()).toEqual([]);
      await btn(s,'存草稿').click();
      await expect(s.locator('.saved-note')).toContainText('已存到账号');
      await btn(s,'预览').click();
      await expect(s.locator('.studio-preview .poll-option')).toHaveCount(2);
      await btn(s,'继续编辑').click();
      await btn(s,'发动态').click();
      await expect(s.locator('.poll-build')).toHaveCount(0);
      await btn(s,'发投票').click();
      await expect(s.getByLabel('投票问题')).toHaveValue('哪张地图适合练习？');
      expect(await blocked()).toEqual([]);
      await btn(s,'发布').click();
      await expect(p.locator('.full-story .poll-panel')).toBeVisible();
    });
  }finally{await browser.close();}
});

test('rich guide insertion, safe preview, directory links, publication and profile placement',async({browser})=>{
  await localParty(browser,async({a,b,host})=>{
    await jump(a,'forum/guide');
    await expect(a.locator('.forum-tools')).toBeVisible();
    const s=await write(a);
    await expect(btn(s,'写攻略')).toHaveAttribute('aria-pressed','true');
    await s.locator('.game-line select').selectOption('cook');
    await s.getByLabel('标题',{exact:true}).fill('双人厨房分工指南');
    await btn(s,'使用攻略模板').click();
    const body=s.getByLabel('正文',{exact:true});
    await expect(body).toHaveValue(/## 操作步骤/);
    await body.fill('## 先说好分工\n一人负责切菜，一人负责出餐。\n\n## 压缩走动路线\n1. 提前摆好盘子\n2. 传递食材\n> 火候快到时，先关火。\n\n[官方页面](https://example.org/guide)\n');
    await body.evaluate(el=>{const i=el.value.indexOf('提前摆好盘子');el.setSelectionRange(i,i+6);});
    await btn(s,'加粗').click();
    await expect(body).toHaveValue(/\*\*提前摆好盘子\*\*/);
    await s.locator('.photo-editor input[type=file]').setInputFiles('src/assets/games/cook.png');
    await expect(btn(s,'插入图片 1')).toBeEnabled();
    await body.evaluate(el=>el.setSelectionRange(el.value.length,el.value.length));
    await btn(s,'插入图片 1').click();
    await expect(body).toHaveValue(/!\[图片说明\]/);
    await s.locator('.writing').evaluate(el=>el.scrollIntoView({block:'start'}));await fits(a);await shot(a,'guide-tools');
    await btn(s,'预览').click();
    await expect(s.locator('.guide-toc button')).toHaveCount(2);
    await expect(s.locator('.guide-line strong')).toContainText('提前摆好盘子');
    await expect(s.locator('.guide-article figure img')).toHaveCount(1);
    await expect(s.locator('.studio-preview .post-gallery')).toHaveCount(0);
    await btn(s,'发布').click();
    await goPost(a,b);
    await expect(b.locator('.guide-toc button')).toHaveCount(2);
    await expect(b.locator('.guide-article a')).toHaveAttribute('rel',/noreferrer/);
    await fits(b);await b.evaluate(()=>scrollTo(0,0));await shot(b,'guide-reader');
    await btn(b.locator('.guide-toc'),'压缩走动路线').click();
    await expect(b.locator('.guide-article h2').last()).toBeFocused();
    await btn(a,'置顶到主页').click();
    await expect(btn(a,'取消主页置顶')).toBeVisible();
    await jump(b,'player/'+host.id);
    await expect(b.locator('.post-distinctions')).toContainText('主页置顶');
  });
});

test('discussion with an image, reactions, pin, edit, filter and conversation scope',async({browser})=>{
  await localParty(browser,async({a,b,host,guest})=>{
    const {post}=await host.ask('/posts',{content:'说说你最喜欢的地图吧。',title:'彩虹六号地图讨论',gameName:'彩虹六号：围攻'});
    const endpoint='/posts/'+post.id+'/comments';
    await host.ask(endpoint,{content:'我先来，俱乐部。'});
    await jump(b,'post/'+post.id);
    await expect(reply(b,0)).toContainText('楼主');
    await btn(reply(b,0),'回复').click();
    await b.locator('.thread textarea').fill('边境的走廊更有意思。');
    await btn(b,'评论表情').click();await btn(b.locator('.thread'),'🎯').click();
    await b.locator('.thread-media input').setInputFiles('src/assets/games/siege.png');
    await expect(b.locator('.comment-attachment img')).toBeVisible();
    await btn(b,'发送回复').click();
    await expect(reply(b,1).locator('.comment-picture img')).toBeVisible();
    await jump(a,'post/'+post.id);
    await btn(reply(a,1),'置顶评论').click();
    await expect(reply(a,0)).toContainText('边境');
    await btn(reply(a,0),'赞评论').click();
    await btn(a.locator('.discussion-filter'),'热门').click();
    await expect(btn(reply(a,0),'赞评论')).toHaveAttribute('aria-pressed','true');
    await fits(a);await a.locator('.thread').evaluate(el=>el.scrollIntoView({block:'start'}));await shot(a,'comment-thread');
    await btn(a.locator('.discussion-filter'),'只看楼主').click();
    await expect(a.locator('.thread .reply')).toHaveCount(1);
    await btn(a.locator('.discussion-filter'),'只看楼主').click();
    await a.locator('.reply-commands button').filter({hasText:'查看对话'}).first().click();
    await expect(btn(a,'返回全部评论')).toBeVisible();await btn(a,'返回全部评论').click();
    await btn(b,'编辑评论').click();
    await b.getByLabel('修改评论内容').fill('边境的走廊更有意思，记得带闪光。');
    await btn(b,'保存评论').click();
    await expect(b.locator('.thread')).toContainText('已编辑');
    expect((await guest.ask(endpoint)).comments.some(c=>c.pinned)).toBe(false);
  });
});

test('topic, game, tag, time, poll search and empty reset survive back navigation on mobile and desktop',async({browser})=>{
  await localParty(browser,async({a,host,guest,visit,db})=>{
    const {post}=await host.ask('/posts',{poll:{question:'本周末带什么阵容？',multiple:false,hours:24,options:['双前排','双辅助']},
      tags:['上分交流','阵容研究'],gameName:'英雄联盟手游'});
    await guest.ask('/posts',{type:'guide',title:'新手农场第一年怎么开局',content:'## 第一季\n先种防风草，准备下矿的食物。',
      gameName:'星露谷物语',tags:['新手攻略','合作']});
    await host.ask('/posts',{type:'discussion',title:'周末一起打零建造吗？',content:'晚上八点，欢迎来组。',
      gameName:'堡垒之夜',tags:['上分交流']});
    await db.prepare('UPDATE posts SET featured=1,pinned_until=? WHERE id=?').bind(Date.now()+86400000,post.id).run();
    await jump(a,'forum');
    await btn(a,'探索社区').click();
    const tools=a.locator('.forum-tools'),cards=a.locator('.post-card');
    await expect(tools.locator('.topic-bar')).toContainText('上分交流');
    await expect(cards).toHaveCount(3);await fits(a);await shot(a,'community-hub');
    await btn(tools,'精选').click();await expect(cards).toHaveCount(1);
    await btn(tools,'投票').click();await tools.locator('.forum-search button').click();
    await tools.getByLabel('筛选游戏').selectOption('rift');
    await tools.getByLabel('发布时间').selectOption('7');
    await tools.getByLabel('只看进行中的投票').check();
    await tools.getByLabel('搜索社区帖子').fill('双辅助');
    await expect(cards).toHaveCount(1);await expect(cards).toContainText('本周末');
    await fits(a);await shot(a,'forum-filters');
    await cards.locator('.poll-teaser').click();
    await expect(a.locator('.poll-panel')).toBeVisible();
    await a.goBack();
    await expect(tools.getByLabel('搜索社区帖子')).toHaveValue('双辅助');
    await expect(cards).toHaveCount(1);
    await tools.getByLabel('搜索社区帖子').fill('1 2 3 4 5 6 7 8 9');
    await expect(a.getByText('每次最多搜索 8 个关键词。')).toBeVisible();
    await tools.getByLabel('搜索社区帖子').fill('完全不匹配');
    await expect(cards).toHaveCount(0);await btn(a,'查看全部帖子').click();
    await expect(cards).toHaveCount(3);
    await tools.locator('.topic-bar button').filter({hasText:'上分交流'}).first().click();
    await expect(cards).toHaveCount(2);
    const desktop=await visit(guest,'forum',{isMobile:false,hasTouch:false,viewport:{width:1344,height:920}});
    await expect(desktop.locator('.post-card')).toHaveCount(3);
    await shot(desktop,'forum-desktop');
  });
});

test('Chromium can upload a real H.264 clip, seek privately, publish, browse and play it without autoplay',async()=>{
  const browser=await chromium.launch({executablePath:process.env.WASD_CHROMIUM});
  try{
    await localParty(browser,async({a,b})=>{
      const s=await write(a);
      await btn(s,'晒高光').click();
      await s.locator('.game-line select').selectOption('fortnite');
      await s.getByLabel('标题',{exact:true}).fill('零建造精彩瞬间');
      const file=s.locator('.clip-field input');
      await file.setInputFiles({name:'no.mov',mimeType:'video/quicktime',buffer:Buffer.from('invalid')});
      await expect(s.locator('.clip-field [role=alert]')).toContainText('MP4');
      const payload=a.waitForResponse(r=>r.url().endsWith('/upload/clip'));
      await file.setInputFiles('tests/fixtures/short.mp4');
      const response=await payload;
      expect(response.status()).toBe(200);
      const preview=s.locator('.clip-field video');
      await expect(preview).toBeVisible({timeout:12000});
      await expect.poll(()=>preview.evaluate(el=>el.duration)).toBe(1);
      await fits(a);await btn(s,'预览').click();
      await expect(s.locator('.studio-preview video')).toBeVisible();
      await btn(s,'发布').click();await expect(a.locator('.full-story video')).toBeVisible();
      await jump(b,'forum/video');
      await expect(b.locator('.clip-still')).toBeVisible();
      await expect(b.locator('video')).toHaveCount(0);
      await btn(b,'播放短视频').click();
      const movie=b.locator('.post-card video');
      await expect.poll(()=>movie.evaluate(el=>el.readyState)).toBeGreaterThanOrEqual(2);
      await movie.evaluate(el=>{el.pause();el.currentTime=.4;});
      await expect.poll(()=>movie.evaluate(el=>el.currentTime)).toBeCloseTo(.4,1);
      await expect.poll(()=>movie.evaluate(el=>el.videoWidth)).toBe(320);
      await fits(b);await shot(b,'short-video');
    },{networkMedia:true,pollGuest:true});
  }finally{await browser.close();}
});

test('small screens, translated controls and safe guide links fit both color schemes',async({browser})=>{
  await localParty(browser,async({a,b,host})=>{
    const {post}=await host.ask('/posts',{type:'guide',title:'操作顺序',gameName:'金铲铲之战',content:[
      '## 开局','<strong>保留原文</strong>','## 运营','[比赛](https://example.com/rules)',
      '[不可用](file:///tmp/guide)','![未上传的图片](https://example.org/outside.jpg)',
      '![别人的附件](/media/'+crypto.randomUUID()+'.png)','```','## 代码内容','```'
    ].join('\n')});
    await jump(a,'post/'+post.id);
    const article=a.locator('.guide-article');
    await expect(article.locator('h2')).toHaveCount(2);
    await expect(article.locator('a')).toHaveCount(1);
    await expect(article.locator('pre')).toContainText('## 代码内容');
    await expect(article.locator('img,strong')).toHaveCount(0);
    await expect(article).toContainText('<strong>保留原文</strong>');
    await b.evaluate(()=>{localStorage.setItem('language','en');localStorage.setItem('theme','light');});
    await b.reload();
    await jump(b,'forum/poll');
    await expect(btn(b.locator('.forum-quick'),'Polls')).toHaveAttribute('aria-pressed','true');
    await fits(b);
    const s=await write(b);
    await expect(s.locator('.poll-build')).toBeVisible();
    await s.getByLabel('Question',{exact:true}).fill('Which game should we play next?');
    await s.getByLabel('Choice 1',{exact:true}).fill('Stardew Valley');
    await s.getByLabel('Choice 2',{exact:true}).fill('Overcooked! 2');
    await fits(b);await shot(b,'poll-en');
    await b.setViewportSize({width:320,height:395});
    await expect(btn(s,'Publish')).toBeInViewport({ratio:1});
    await expect(btn(s,'Save draft')).toBeInViewport({ratio:1});
    await a.evaluate(()=>{localStorage.setItem('language','zh-TW');location.hash='#/forum';});
    await a.reload();
    await btn(a,'探索社群').click();
    await expect(btn(a.locator('.forum-quick'),'精選')).toBeVisible();
    await fits(a);
    const other=await write(a);
    await btn(other,'發投票').click();
    await expect(other.getByLabel('投票問題')).toBeVisible();
    await fits(a);await shot(a,'poll-tw');
  });
});
