import {test,expect,chromium} from '@playwright/test';
import {btn,fits,localParty,shot} from './duo-browser.mjs';

test.use({browserName:'webkit'});
test.setTimeout(110000);
const forum=p=>btn(p.locator('.top-inner nav'),'社区').click();
const chip=(p,name)=>p.locator('.story-bar .story-chip').filter({hasText:name});
const viewer=p=>p.locator('.story-viewer');
const friends=async(a,b)=>{
  const {requestId}=await a.ask('/friends/add',{friendId:b.id});
  await b.ask('/friends/requests/'+requestId,{action:'accept'});
};
const publish=async(actor,content,gameName='CS2')=>(await actor.ask('/posts',{content,gameName,type:'discussion'})).post;
const fitting=async p=>{
  await fits(p);
  await expect.poll(()=>p.evaluate(()=>Math.max(...Array.from(document.querySelectorAll(
    '.story-strip button,.story-viewer,.story-body,.story-footer,.story-header,.story-controls'
  ),el=>el.scrollWidth-el.clientWidth)))).toBeLessThanOrEqual(1);
};

test('a live post lights the community dot and grouped notice, a private reply reaches only the right friend',async({browser})=>{
  await localParty(browser,async({a,b,host,guest})=>{
    await forum(a);
    await expect(a.locator('.story-bar')).toHaveCount(0);
    const first=await publish(guest,'终于拿下第一场胜利！');
    await expect(a.locator('.nav-item .story-dot')).toHaveCount(1,{timeout:9500});
    await expect(chip(a,'夏日橘子汽水')).toHaveAttribute('aria-label',/1 条未读/);
    await publish(guest,'再来一局？');
    await expect(chip(a,'夏日橘子汽水')).toHaveAttribute('aria-label',/2 条未读/);
    await btn(a,'通知').click();
    const note=a.locator('.story-notice');
    await expect(note).toHaveCount(1);
    await expect(note).toContainText('2 条新动态');
    await note.click();
    const view=viewer(a);
    await expect(view).toContainText('终于拿下第一场胜利！');
    await expect(view.locator('.story-header strong')).toHaveText('夏日橘子汽水');
    await btn(view,'点赞').click();
    await expect(btn(view,'点赞')).toHaveAttribute('aria-pressed','true');
    expect((await guest.ask('/posts/'+first.id)).post.likes).toBe(1);
    await btn(view,'表情').click();
    await btn(view,'🔥').click();
    const field=view.getByRole('textbox');
    await expect(field).toHaveValue('🔥');
    await field.fill('这一局太帅了 🔥');
    await expect.poll(async()=>(await guest.ask('/messages/'+host.id)).messages.length).toBe(0);
    await btn(view,'发送私信').click();
    await expect(view.getByRole('status')).toHaveText('已发送私信');
    await expect(field).toHaveValue('');
    const {messages}=await guest.ask('/messages/'+host.id);
    expect(messages.map(m=>[m.content,m.story.id])).toEqual([['这一局太帅了 🔥',first.id]]);
    expect((await host.ask('/posts/'+first.id)).post.comments).toBe(0);
    await expect.poll(async()=>(await host.ask('/friends')).stories.items.filter(i=>i.seen).map(i=>i.id)).toEqual([first.id]);
    await btn(view,'下一条动态').click();
    await expect(view).toContainText('再来一局？');
    await expect(a.locator('.nav-item .story-dot')).toHaveCount(0,{timeout:7000});
    await btn(view,'关闭动态').click();
    await expect(a.locator('.story-ring[data-state=seen]')).toHaveCount(1);
    await a.reload();
    await expect(chip(a,'夏日橘子汽水')).toHaveAttribute('aria-label',/已读/);
    await btn(b,'私信 冬青').click();
    await expect(b.locator('.chat-line .story-quote')).toContainText('终于拿下第一场胜利！');
    await b.locator('.chat-line .story-quote').click();
    await expect(b.locator('.full-story')).toContainText('终于拿下第一场胜利！');
  });
});

test('the tray groups friends, hides private presence and keeps a stable swipe order without marking skipped stories',async({browser})=>{
  await localParty(browser,async({a,host,guest,player})=>{
    const c=await player('星月'),d=await player('小夜');
    await friends(host,c);
    await friends(host,d);
    await c.ask('/privacy',{presence:false,allowRequests:true},'PUT');
    await publish(d,'加时赛的最后一秒，终于反超了！','无畏契约');
    await publish(c,'今晚一起跑图吗？','原神');
    await publish(guest,'这局配合太默契了！');
    await publish(guest,'下次继续一起打');
    await forum(a);
    await a.reload();
    const bar=a.locator('.story-bar');
    await expect(bar.locator('.story-chip')).toHaveCount(4);
    await expect(chip(a,'星月').locator('.story-presence')).toHaveCount(0);
    await expect(chip(a,'夏日橘子汽水').locator('.story-presence')).toHaveCount(1);
    await fitting(a);
    await expect(a.locator('.stream-post').first()).toBeVisible();
    await shot(a,'stories-community');
    await btn(a,'通知').click();
    await expect(a.locator('.story-notice')).toContainText('3 位好友更新了动态');
    await expect(a.locator('.story-notice')).toContainText('4 条新动态');
    await shot(a,'stories-notices');
    await a.keyboard.press('Escape');
    await chip(a,'夏日橘子汽水').click();
    const view=viewer(a),stage=view.locator('.story-stage');
    await expect(stage).toContainText('这局配合太默契了！');
    await fitting(a);
    await shot(a,'stories-text');
    const box=await stage.boundingBox(),y=box.y+box.height*.5;
    const gesture=async(dx,dy,hold=0)=>{
      await a.mouse.move(180,y);
      await a.mouse.down();
      await expect(stage).toHaveAttribute('data-paused','true');
      if(hold)await a.waitForTimeout(hold);
      await a.mouse.move(180+dx,y+dy,{steps:5});
      await a.mouse.up();
    };
    await gesture(0,0,400);
    await expect(stage).toContainText('这局配合太默契了！');
    await view.getByRole('textbox').fill('只留给这位好友');
    await gesture(-108,2);
    await expect(stage).toContainText('今晚一起跑图吗？');
    await expect(view.getByRole('textbox')).toHaveValue('');
    await gesture(108,3);
    await expect(stage).toContainText('这局配合太默契了！');
    await expect(view.getByRole('textbox')).toHaveValue('只留给这位好友');
    await a.touchscreen.tap(325,y);
    await expect(stage).toContainText('下次继续一起打');
    await a.touchscreen.tap(42,y);
    await expect(stage).toContainText('这局配合太默契了！');
    await gesture(2,111);
    await expect(view).toHaveCount(0);
    await btn(a,'通知').click();
    await btn(a,'全部已读').click();
    await expect(a.locator('.story-notice')).toHaveCount(0);
    await expect(a.locator('.nav-item .story-dot')).toHaveCount(0);
    await a.keyboard.press('Escape');
    await expect(bar.locator('[data-state=unread]')).toHaveCount(0);
    await publish(c,'出发了','原神');
    await expect(bar.locator('[data-state=unread]')).toHaveCount(1,{timeout:8500});
    await chip(a,'星月').click();
    await expect(stage).toContainText('出发了');
    await c.ask('/blocks',{peer:host.id});
    await expect(view).toHaveCount(0,{timeout:8500});
    await expect(chip(a,'星月')).toHaveCount(0);
  });
});

test('multi-photo stories use the public post, sync a second device, respect reduced motion and stop when deleted',async({browser})=>{
  await localParty(browser,async({a,b,host,guest,visit})=>{
    await forum(a);
    await forum(b);
    await btn(b,'快速发动态').click();
    const editor=b.locator('.moment-editor');
    await editor.locator('textarea').fill('打完这局，下一站去哪？');
    await editor.locator('select').selectOption('delta');
    await editor.locator('input[type=file]').setInputFiles(['src/assets/games/delta.png','src/assets/games/naraka.png']);
    await expect(editor.locator('.photo-tile')).toHaveCount(2,{timeout:25000});
    await btn(editor,'发布动态').click();
    await expect(b.locator('.stream-post').first()).toContainText('打完这局');
    const {posts:[post]}=await guest.ask('/posts');
    await expect(chip(a,'夏日橘子汽水')).toHaveAttribute('aria-label',/1 条未读/);
    const pc=await visit(host,'forum',{isMobile:false,hasTouch:false,viewport:{width:1180,height:820},reducedMotion:'no-preference'});
    await expect(chip(pc,'夏日橘子汽水')).toHaveAttribute('aria-label',/1 条未读/);
    await chip(a,'夏日橘子汽水').click();
    const view=viewer(a),stage=view.locator('.story-stage');
    await expect(stage.locator('img').first()).toHaveAttribute('src',post.images[0]);
    await expect(stage).toHaveAttribute('data-paused','true');
    await expect(stage).toContainText('1 / 2');
    await fitting(a);
    await expect.poll(()=>stage.locator('img').first().evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
    await shot(a,'stories-photo');
    await expect(chip(pc,'夏日橘子汽水')).toHaveAttribute('aria-label',/已读/,{timeout:9000});
    await btn(view,'继续播放').click();
    await expect(stage).toHaveAttribute('data-paused','false');
    await expect(stage).toContainText('2 / 2',{timeout:12000});
    await expect(stage.locator('img').first()).toHaveAttribute('src',post.images[1]);
    await view.getByRole('textbox').fill('一起走！');
    await expect(stage).toHaveAttribute('data-paused','true');
    await a.setViewportSize({width:320,height:345});
    await expect(btn(view,'发送私信')).toBeInViewport();
    await a.setViewportSize({width:390,height:795});
    // Capture focus when the first story replaces the loader. Waiting for
    // the eventual focus target hides lost shortcuts on a busy browser.
    await pc.evaluate(()=>{
      new MutationObserver((_,watch)=>{
        const body=document.querySelector('.story-body');
        if(!body)return;
        watch.disconnect();
        window.storyFocusedOnMount=body===document.activeElement;
      }).observe(document.body,{childList:true,subtree:true});
    });
    await chip(pc,'夏日橘子汽水').click();
    const desktop=viewer(pc);
    await expect(desktop).toContainText('1 / 2');
    await pc.keyboard.down('Space');
    await pc.keyboard.down('Space');
    await pc.keyboard.up('Space');
    expect(await pc.evaluate(()=>window.storyFocusedOnMount)).toBe(true);
    await expect(desktop.locator('.story-stage')).toHaveAttribute('data-paused','true');
    await pc.keyboard.press('ArrowRight');
    await expect(desktop).toContainText('2 / 2');
    await pc.keyboard.press('ArrowLeft');
    await expect(desktop).toContainText('1 / 2');
    await expect.poll(()=>desktop.locator('.story-stage img').first().evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
    await shot(pc,'stories-desktop');
    await btn(desktop,'查看原帖').click();
    await expect(pc.locator('.full-story')).toContainText('打完这局');
    await guest.ask('/posts/'+post.id,undefined,'DELETE');
    await expect(view).toHaveCount(0,{timeout:9000});
    await expect(a.locator('.story-bar')).toHaveCount(0);
    expect((await guest.ask('/messages/'+host.id)).messages).toHaveLength(0);
  });
});

test('Chromium plays a real inline MP4 muted, resumes and advances at the end without live events',async()=>{
  const browser=await chromium.launch({executablePath:process.env.WASD_CHROMIUM});
  try{
    await localParty(browser,async({a,b,host})=>{
      await a.locator('button.publish').click();
      const editor=a.locator('.write-sheet');
      await btn(editor,'晒高光').click();
      await editor.locator('.game-line select').selectOption('fortnite');
      await editor.getByLabel('标题',{exact:true}).fill('零建造精彩瞬间');
      await editor.locator('.clip-field input').setInputFiles('tests/fixtures/short.mp4');
      await expect(editor.locator('.clip-field video')).toBeVisible({timeout:12000});
      await btn(editor,'预览').click();
      await btn(editor,'发布').click();
      await expect(a.locator('.full-story video')).toBeVisible();
      await publish(host,'再来一局双排吗？');
      await forum(b);
      await b.reload();
      await chip(b,'冬青').click();
      const view=viewer(b),video=view.locator('video');
      await expect(video).toBeVisible();
      await expect.poll(()=>video.evaluate(v=>[v.videoWidth,v.muted,v.playsInline,v.paused])).toEqual([320,true,true,true]);
      await btn(view,'开启声音').click();
      await expect.poll(()=>video.evaluate(v=>v.muted)).toBe(false);
      await btn(view,'静音').click();
      await btn(view,'继续播放').click();
      await expect(view).toContainText('再来一局双排吗？',{timeout:8000});
      await expect(view.locator('video')).toHaveCount(0);
    },{networkMedia:true,pollGuest:true});
  }finally{await browser.close();}
});

test('the plus starts the same public quick editor and own posts never prompt for a private reply',async({browser})=>{
  await localParty(browser,async({a,host,guest})=>{
    const another=await publish(guest,'今晚有空吗？');
    await forum(a);
    await btn(a.locator('.story-self'),'发动态').click();
    const editor=a.locator('.moment-editor');
    await expect(editor).toContainText('公开');
    await shot(a,'stories-compose');
    await editor.locator('textarea').fill('今晚十点约一局');
    await btn(editor,'收起草稿').click();
    await btn(a.locator('.story-self'),'发动态').click();
    await expect(editor.locator('textarea')).toHaveValue('今晚十点约一局');
    await btn(editor,'发布动态').click();
    await chip(a,'我的动态').click();
    const view=viewer(a);
    await expect(view).toContainText('今晚十点约一局');
    await expect(view.getByRole('textbox')).toHaveCount(0);
    await btn(view,'关闭动态').click();
    await btn(a,'添加新动态').click();
    await expect(editor.locator('textarea')).toHaveValue('');
    await btn(editor,'收起草稿').click();
    await chip(a,'夏日橘子汽水').click();
    await expect(view).toContainText('今晚有空吗？');
    const hide=hide=>host.ask('/forum/hidden',{owner:host.id,post:another.id,hide,revision:0},'PUT');
    await hide(true);
    await expect(view).toHaveCount(0,{timeout:8000});
    await expect(a.locator('.story-bar')).toHaveCount(0);
    await hide(false);
    await expect(chip(a,'夏日橘子汽水')).toBeVisible({timeout:8000});
  });
});

test('a match takes priority over playback, opening the room leaves no accidental private message',async({browser})=>{
  await localParty(browser,async({a,b,guest,host})=>{
    await a.emulateMedia({reducedMotion:'no-preference'});
    for(const p of [a,b]){
      await btn(p.locator('.top-inner nav'),'匹配').click();
      await p.locator('.game-strip [data-game="lol"]').click();
    }
    await a.locator('.match-launch').click();
    await expect(a.locator('.inline-queue')).toBeVisible();
    await publish(guest,'今晚一起开黑吗？','英雄联盟');
    await expect(a.locator('.nav-item .story-dot')).toBeVisible({timeout:8500});
    await expect(a.locator('.inline-queue')).toBeVisible();
    await expect(viewer(a)).toHaveCount(0);
    await btn(a,'去社区逛逛').click();
    await chip(a,'夏日橘子汽水').click();
    const view=viewer(a),stage=view.locator('.story-stage');
    await expect(stage).toHaveAttribute('data-paused','false');
    await b.locator('.match-launch').click();
    await expect(view.locator('.story-match')).toContainText('匹配成功',{timeout:7500});
    await shot(a,'stories-match');
    await expect(stage).toHaveAttribute('data-paused','true');
    await expect(a).toHaveTitle(/等待准备/);
    await view.locator('.story-match').click();
    await expect(view).toHaveCount(0);
    await expect(a.locator('.duo-lobby')).toContainText('夏日橘子汽水');
    await expect(btn(a,'准备')).toBeVisible();
    expect((await guest.ask('/messages/'+host.id)).messages).toHaveLength(0);
  });
});

test('a failed story load stays unread and retrying a lost private reply acknowledgement cannot duplicate it',async({browser})=>{
  await localParty(browser,async({a,host,guest})=>{
    const post=await publish(guest,'还差一个队友，谁来？');
    await forum(a);
    await a.route('**/api/1/forum/stories/*',r=>r.fulfill({status:503,json:{error:503}}),{times:1});
    await chip(a,'夏日橘子汽水').click();
    const view=viewer(a);
    await expect(view.getByRole('alert')).toContainText('动态加载失败');
    expect((await host.ask('/friends')).stories.items[0].seen).toBe(0);
    await a.route('**/api/1/forum/stories/read',route=>route.abort(),{times:1});
    await btn(view,'重试').click();
    await expect(view).toContainText(post.content);
    await expect.poll(async()=>(await host.ask('/friends')).stories.items[0].seen,{timeout:6500}).toBe(1);
    await a.route('**/api/1/messages/send',async route=>{
      await host.ask('/messages/send',route.request().postDataJSON());
      await route.abort();
    },{times:1});
    await view.getByRole('textbox').fill('我来！');
    await btn(view,'表情').click();
    await shot(a,'stories-reply');
    await btn(view,'🎮').click();
    await btn(view,'发送私信').click();
    await expect(view.getByRole('status')).toContainText('发送失败');
    await expect(view.getByRole('textbox')).toHaveValue('我来！🎮');
    await btn(view,'发送私信').click();
    await expect(view.getByRole('status')).toHaveText('已发送私信');
    const {messages}=await guest.ask('/messages/'+host.id);
    expect(messages.map(m=>[m.content,m.story.id])).toEqual([['我来！🎮',post.id]]);
  });
});

test('recent friends take priority, a wheel only moves an overflowing row and a long caption fits in all locales',async({browser})=>{
  await localParty(browser,async({a,host,guest,player})=>{
    await host.ask('/messages/send',{id:crypto.randomUUID(),recipientId:guest.id,content:'一起玩吗？'});
    await publish(guest,'一起玩吧 '.repeat(118));
    for(const name of ['奇遇','小风','小鱼']){
      const player2=await player(name);
      await friends(host,player2);
      await publish(player2,'准备出发');
    }
    await forum(a);
    await a.setViewportSize({width:320,height:640});
    await a.evaluate(()=>{localStorage.setItem('language','en');localStorage.setItem('theme','light');});
    await a.reload();
    const strip=a.locator('.story-strip'),friendsOnly=strip.locator(':scope > button');
    await expect(friendsOnly).toHaveCount(4);
    await expect(friendsOnly.first()).toHaveAttribute('aria-label',/夏日橘子汽水 · 1 unread/);
    const wheel=delta=>strip.evaluate((el,deltaY)=>{
      const event=new WheelEvent('wheel',{deltaY,bubbles:true,cancelable:true});
      el.dispatchEvent(event);return {cancelled:event.defaultPrevented,left:el.scrollLeft};
    },delta);
    expect((await wheel(-100)).cancelled).toBe(false);
    const scroll=await wheel(200);
    expect(scroll.cancelled).toBe(true);
    expect(scroll.left).toBeGreaterThan(0);
    expect((await wheel(200)).cancelled).toBe(false);
    await wheel(-200);
    await friendsOnly.first().click();
    const view=viewer(a);
    await expect(view.getByRole('textbox')).toHaveAccessibleName('Private reply');
    await expect(view.locator('.story-copy')).toContainText('一起玩吧');
    await fitting(a);
    await btn(view,'Close story').click();
    await a.evaluate(()=>localStorage.setItem('language','zh-TW'));
    await a.reload();
    await chip(a,'夏日橘子汽水').click();
    await expect(view.getByRole('textbox')).toHaveAccessibleName('私訊回覆');
    await btn(view,'關閉動態').click();
  });
});
