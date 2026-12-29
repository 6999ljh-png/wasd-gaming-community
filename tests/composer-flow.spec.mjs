import {test,expect,chromium} from '@playwright/test';
import {btn,localParty} from './duo-browser.mjs';

test.use({browserName:'webkit'});
test.setTimeout(90000);
async function write(p){
  await p.locator('button.publish').click();
  const s=p.locator('.write-sheet');
  await expect(s).toBeVisible();
  return s;
}
const input=(s,name)=>s.getByLabel(name,{exact:true});
const chooseGame=(s,id)=>s.locator('.game-line select').selectOption(id);
const body=s=>input(s,'正文');
const upload=(s,files)=>s.locator('.photo-editor input[type=file]').setInputFiles(files);
const photos=s=>s.locator('.photo-select img');
const pictures=['delta.png','cook.png','itt.png'].map(name=>'src/assets/games/'+name);

test('Enter in title, tags and video URL must not publish a post or open a team',async({browser})=>{
  await localParty(browser,async({a,host})=>{
    const s=await write(a);
    await body(s).fill('今晚双排');
    const title=input(s,'标题');
    await title.fill('找队友');
    await title.press('Enter');
    await expect(body(s)).toBeFocused();
    await body(s).press('Enter');
    await expect(body(s)).toHaveValue('今晚双排\n');
    await btn(s,'找搭子').click();
    await btn(s,'视频链接').click();
    await input(s,'视频地址').fill('https://example.org/highlights');
    await input(s,'视频地址').press('Enter');
    await input(s,'话题标签').fill('#双排');
    await input(s,'话题标签').press('Enter');
    await btn(s,'预览').click();
    await expect(s.locator('.studio-preview')).toContainText('#双排');
    expect((await host.ask('/posts')).posts).toHaveLength(0);
    await btn(s,'继续编辑').click();
    await btn(s,'发动态').click();
    await btn(s,'发布').press('Enter');
    await expect(a).toHaveURL(/#\/post\//);
    expect((await host.ask('/posts')).posts).toHaveLength(1);
  });
});

test('a scheduled team never turns into an immediate launch when switching post types',async({browser})=>{
  await localParty(browser,async({a,host})=>{
    const s=await write(a);
    await btn(s,'找搭子').click();
    await chooseGame(s,'itt');
    await btn(s,'预约时间').click();
    const when=s.locator('input[type=datetime-local]');
    const starts=await when.inputValue();
    await input(s,'设备').selectOption('pc');
    await input(s,'游戏进度').selectOption('tree');
    await btn(s,'直接加入').click();
    await btn(s,'开麦不限').click();
    await body(s).fill('今晚邀请');
    for(const mode of ['发投票','发动态','写攻略','晒高光']){
      await btn(s,mode).click();
      await expect(s.locator('.rally-plan')).toHaveCount(0);
      await btn(s,'找搭子').click();
      await expect(btn(s,'预约时间')).toHaveAttribute('aria-pressed','true');
      await expect(when).toHaveValue(starts);
      await expect(input(s,'游戏进度')).toHaveValue('tree');
      await expect(btn(s,'队长审批')).toHaveAttribute('aria-pressed','true');
      await expect(btn(s,'全员开麦')).toHaveAttribute('aria-pressed','true');
      await expect(btn(s,'发布并开队')).toHaveCount(0);
    }
    await btn(s,'存草稿').click();
    await expect(s.locator('.saved-note')).toContainText('已存到账号');
    const [{value}]=(await host.ask('/drafts')).drafts;
    expect(value.plan).toMatchObject({approval:true,requireMic:true,capacity:2});
    expect(value.plan.starts).toBeGreaterThan(Date.now());
    expect(value.poll).toBeUndefined();
  });
});

test('disabling recruitment survives game and mode changes and keeps the post unlinked',async({browser})=>{
  await localParty(browser,async({a})=>{
    const s=await write(a);
    await btn(s,'找搭子').click();
    await chooseGame(s,'delta');
    await btn(s,'招募卡').click();
    await body(s).fill('只想发个找搭子的帖子。');
    await chooseGame(s,'itt');
    await expect(btn(s,'招募卡')).toHaveAttribute('aria-pressed','false');
    await btn(s,'发动态').click();await btn(s,'找搭子').click();
    await expect(s.locator('.rally-plan')).toHaveCount(0);
    await btn(s,'预览').click();
    await expect(s.locator('.plan-summary')).toHaveCount(0);
    await btn(s,'发布').click();
    await expect(a.locator('.full-story')).toBeVisible();
    await expect(a.locator('.rally-panel')).toHaveCount(0);
  });
});

test('temporarily hiding the card preserves the booking and changing games clears incompatible rules',async({browser})=>{
  await localParty(browser,async({a})=>{
    const s=await write(a);
    await btn(s,'找搭子').click();
    await chooseGame(s,'delta');
    await btn(s,'预约时间').click();
    const when=s.locator('input[type=datetime-local]');
    const starts=await when.inputValue();
    await input(s,'行动模式').selectOption('extraction');
    await input(s,'行动地图').selectOption('dam');
    await btn(s,'直接加入').click();
    await btn(s,'招募卡').click();
    await expect(when).toHaveCount(0);
    await btn(s,'招募卡').click();
    await expect(when).toHaveValue(starts);
    await expect(input(s,'行动地图')).toHaveValue('dam');
    await chooseGame(s,'itt');
    await expect(input(s,'行动地图')).toHaveCount(0);
    await expect(when).toHaveValue(starts);
    await expect(btn(s,'队长审批')).toHaveAttribute('aria-pressed','true');
    await btn(s,'预览').click();
    await expect(s.locator('.plan-head')).toContainText('1/2');
    await btn(s,'发布').click();
    await expect(a.locator('.rally-panel')).toContainText('开玩前 30 分钟');
  });
});

test('cropping a guide image keeps it inside its section with the original caption',async({browser})=>{
  await localParty(browser,async({a})=>{
    const s=await write(a);
    await btn(s,'写攻略').click();
    await input(s,'标题').fill('地图教学');
    await body(s).fill('## 第一处点位\n');
    await upload(s,pictures[0]);
    await btn(s,'插入图片 1').click();
    const old=await photos(s).first().getAttribute('src');
    await body(s).fill((await body(s).inputValue()).replace('图片说明','这里是出口')+'\n## 走法');
    await btn(s,'裁剪').click();
    await btn(a,'16∶9').click();
    await btn(a,'应用裁剪').click();
    await expect(photos(s).first()).not.toHaveAttribute('src',old);
    const cropped=await photos(s).first().getAttribute('src');
    await btn(s,'预览').click();
    const figure=s.locator('.studio-preview .guide-article figure');
    await expect(figure.locator('img')).toHaveAttribute('src',cropped);
    await expect(figure.locator('figcaption')).toHaveText('这里是出口');
    await expect(s.locator('.studio-preview .post-gallery img')).toHaveCount(0);
    await btn(s,'发布').click();
    await expect(a.locator('.full-story .guide-article figure img')).toHaveAttribute('src',cropped);
  });
});

test('switching drafts resets photo and clip errors, selected picture and editor scroll',async({browser})=>{
  await localParty(browser,async({a,host})=>{
    await host.ask('/drafts',{draft:{type:'discussion',title:'另一个草稿',content:'第二篇内容'}});
    const s=await write(a);
    await upload(s,pictures);
    await expect(photos(s)).toHaveCount(3);
    await btn(s,'编辑图片 3').click();
    await btn(s,'存草稿').click();
    await expect(s.locator('.saved-note')).toContainText('已存到账号');
    const file={name:'wrong.txt',mimeType:'text/plain',buffer:Buffer.from('wrong')};
    await upload(s,file);
    await s.locator('.clip-field input[type=file]').setInputFiles(file);
    await expect(s.getByRole('alert')).toHaveCount(2);
    await s.locator('.studio-main').evaluate(e=>e.scrollTop=e.scrollHeight);
    await btn(s,'草稿箱').click();await a.locator('.draft-row').getByText('另一个草稿').click();
    await expect(input(s,'标题')).toHaveValue('另一个草稿');
    await expect(s.getByRole('alert')).toHaveCount(0);
    await expect(s.locator('.studio-types')).toBeInViewport();
    await btn(s,'草稿箱').click();await a.locator('.draft-row').filter({has:a.locator('img')}).locator('button').first().click();
    await expect(btn(s,'编辑图片 1')).toHaveAttribute('aria-pressed','true');
  });
});

test('removing another image keeps the selected one for the next cover action',async({browser})=>{
  await localParty(browser,async({a})=>{
    const s=await write(a);
    await upload(s,pictures);
    await expect(photos(s)).toHaveCount(3);
    const third=await photos(s).nth(2).getAttribute('src');
    await btn(s,'编辑图片 3').click();
    await s.locator('.photo-x').first().click();
    await expect(s.locator('.photo-select[aria-pressed=true] img')).toHaveAttribute('src',third);
    await btn(s,'设封面').click();
    await expect(photos(s).first()).toHaveAttribute('src',third);
    await btn(s,'预览').click();
    await expect(s.locator('.post-gallery img').first()).toHaveAttribute('src',third);
  });
});

test('removing an embedded guide photo keeps the caption without a stale media link and leaves code alone',async({browser})=>{
  await localParty(browser,async({a})=>{
    const s=await write(a);
    await btn(s,'写攻略').click();
    await input(s,'标题').fill('点位与示例');
    await upload(s,pictures[0]);
    await expect(photos(s)).toHaveCount(1);
    const url=await photos(s).first().getAttribute('src');
    const figure='![出口]('+url+')',example='\n\n```\n'+figure+'\n```';
    await body(s).fill('路线\n'+figure+example);
    await btn(s,'删除所选图片').click();
    await expect(body(s)).toHaveValue('路线\n出口'+example);
    await btn(s,'预览').click();
    await expect(s.locator('.guide-article figure')).toHaveCount(0);
    await expect(s.locator('.guide-article pre')).toHaveText(figure);
  });
});

test('inserting a divider after selecting guide text creates a real divider without losing that text',async({browser})=>{
  await localParty(browser,async({a})=>{
    const s=await write(a);
    await btn(s,'写攻略').click();
    await input(s,'标题').fill('核心技巧');
    await body(s).fill('第一步\n第二步');
    await body(s).evaluate(el=>el.setSelectionRange(0,3));
    await btn(s,'分隔线').click();
    await btn(s,'预览').click();
    const article=s.locator('.guide-article');
    await expect(article.locator('hr')).toHaveCount(1);
    await expect(article).toContainText('第一步');
    await expect(article).toContainText('第二步');
  });
});

test('using a guide template and inserting an emoji does not replace the whole template',async({browser})=>{
  await localParty(browser,async({a})=>{
    const s=await write(a);
    await btn(s,'写攻略').click();
    await btn(s,'使用攻略模板').click();
    await expect(body(s)).toBeFocused();
    await btn(s,'表情').click();
    await btn(s,'🎮').click();
    await expect(body(s)).toHaveValue(/## 操作步骤/);
    await expect(body(s)).toHaveValue(/🎮/);
  });
});

test('whitespace and a mention alone cannot trigger a save rejected as an empty draft',async({browser})=>{
  await localParty(browser,async({a,guest,host})=>{
    const s=await write(a);
    await body(s).fill('   \n');
    await expect(btn(s,'存草稿')).toBeDisabled();
    await btn(s,'提及好友').click();
    await input(s,'通知一位好友').selectOption(guest.id);
    await expect(btn(s,'存草稿')).toBeDisabled();
    await body(s).fill('组队练习');
    await btn(s,'存草稿').click();
    await expect(s.locator('.saved-note')).toContainText('已存到账号');
    const {drafts}=await host.ask('/drafts');
    expect(drafts).toHaveLength(1);
    expect(drafts[0].value.mention).toBe(guest.id);
  });
});

test('an unavailable friend in a saved draft is visible and can be removed before posting',async({browser})=>{
  await localParty(browser,async({host,guest,visit})=>{
    await host.ask('/drafts',{draft:{type:'discussion',content:'周末开黑',mention:guest.id}});
    await host.ask('/friends/'+guest.id,undefined,'DELETE');
    const p=await visit(host);
    const s=await write(p);
    await btn(s,'草稿箱').click();await p.locator('.draft-row').getByText('周末开黑').click();
    const friend=input(s,'通知一位好友');
    await expect(friend).toHaveValue(guest.id);
    await btn(s,'预览').click();
    await expect(s.getByRole('alert')).toContainText('好友');
    await expect(s.locator('.studio-preview')).toHaveCount(0);
    await friend.selectOption('');
    await btn(s,'预览').click();await btn(s,'发布').click();
    await expect(p.locator('.full-story')).toContainText('周末开黑');
    await expect(p.locator('.full-story .post-mention')).toHaveCount(0);
  });
});

test('an empty scheduled time gives actionable feedback before saving a team draft',async({browser})=>{
  await localParty(browser,async({a})=>{
    const s=await write(a);
    await btn(s,'找搭子').click();
    await btn(s,'预约时间').click();
    const time=s.locator('input[type=datetime-local]');
    const starts=await time.inputValue();
    await time.fill('');
    await btn(s,'存草稿').click();
    await expect(s.getByRole('alert')).toContainText('时间');
    await time.fill(starts);
    await btn(s,'存草稿').click();
    await expect(s.locator('.saved-note')).toContainText('已存到账号');
  });
});

test('preview pauses the editor video instead of playing a hidden copy',async()=>{
  const browser=await chromium.launch({executablePath:process.env.WASD_CHROMIUM});
  try{
    await localParty(browser,async({a})=>{
      const s=await write(a);
      await btn(s,'晒高光').click();
      await s.locator('.clip-field input').setInputFiles('tests/fixtures/short.mp4');
      const video=s.locator('.clip-field video');
      await expect(video).toBeVisible();
      await video.evaluate(el=>{el.loop=true;el.muted=true;return el.play();});
      expect(await video.evaluate(el=>el.paused)).toBe(false);
      await btn(s,'预览').click();
      await expect(s.locator('.studio-preview video')).toBeVisible();
      expect(await video.evaluate(el=>el.paused)).toBe(true);
      await btn(s,'继续编辑').click();
      await expect(video).toBeVisible();
      await btn(s,'移除视频').click();
      await expect(btn(s,'视频链接')).toBeEnabled();
      await expect(btn(s,'发布')).toBeDisabled();
    },{networkMedia:true,pollGuest:true});
  }finally{await browser.close();}
});

test('photo sorting commits only when the drag handle is released on a picture',async({browser})=>{
  await localParty(browser,async({a})=>{
    const s=await write(a);
    await upload(s,pictures);
    await expect(photos(s)).toHaveCount(3);
    await s.locator('.studio-main').evaluate(el=>el.scrollTop=el.scrollHeight);
    const order=()=>photos(s).evaluateAll(imgs=>imgs.map(img=>img.src));
    const [first,second,third]=await order();
    async function moveTo(el){
      const r=await el.boundingBox();
      await a.mouse.move(r.x+r.width/2,r.y+r.height/2,{steps:8});
    }
    const handle=s.locator('.photo-grip').last();
    await moveTo(handle);await a.mouse.down();await moveTo(photos(s).first());await a.mouse.up();
    expect(await order()).toEqual([third,first,second]);
    await moveTo(handle);await a.mouse.down();await moveTo(photos(s).first());
    await moveTo(s.locator('.photo-top'));await a.mouse.up();
    expect(await order()).toEqual([third,first,second]);
    await expect(s.locator('.photo-tile.target')).toHaveCount(0);
  });
});

test('switching between now and later keeps a custom time only for the current draft',async({browser})=>{
  await localParty(browser,async({a})=>{
    const s=await write(a);
    await btn(s,'找搭子').click();
    await btn(s,'预约时间').click();
    const time=s.locator('input[type=datetime-local]');
    const future=await a.evaluate(()=>{
      const t=new Date(Date.now()+48*3600000);
      return new Date(t.getTime()-t.getTimezoneOffset()*60000).toISOString().slice(0,16);
    });
    await time.fill(future);
    await btn(s,'现在开玩').click();
    await expect(time).toHaveCount(0);
    await expect(btn(s,'发布并开队')).toBeEnabled();
    await btn(s,'预约时间').click();
    await expect(time).toHaveValue(future);
    await btn(s,'现在开玩').click();
    await btn(s,'发动态').click();await btn(s,'找搭子').click();
    await btn(s,'预约时间').click();
    await expect(time).toHaveValue(future);
    await btn(s,'存草稿').click();
    await expect(s.locator('.saved-note')).toContainText('已存到账号');
    await btn(s,'草稿箱').click();await btn(a,'写新帖').click();
    await btn(s,'找搭子').click();await btn(s,'预约时间').click();
    await expect(time).not.toHaveValue(future);
  });
});
