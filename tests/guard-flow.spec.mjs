import { test,expect } from '@playwright/test';
import { root, uuid, visitor } from './visitor.mjs';
import { vaultFixture } from './vault-fixture.mjs';
import { hash } from '../worker/db.mjs';
import { indexHistory } from '../worker/post-search.mjs';
import { archive } from '../worker/vault.mjs';
import app from '../worker/app.mjs';

test.use({browserName:'webkit',isMobile:true,hasTouch:true,locale:'zh-CN',serviceWorkers:'block',
  viewport:{width:390,height:844},reducedMotion:'reduce'});
const button=(p,name)=>p.getByRole('button',{name,exact:true});
const shot=async(page,name)=>{
  for(const width of [320,390]){
    await page.setViewportSize({width,height:844});
    expect(await page.evaluate(()=>Math.max(document.documentElement.scrollWidth-innerWidth,
      ...[...document.querySelectorAll('[role=dialog]')].map(el=>el.scrollWidth-el.clientWidth)))).toBeLessThanOrEqual(1);
  }
  if(process.env.WASD_UI_OUTPUT){
    if(name==='operations'){
      await page.setViewportSize({width:390,height:1410});
      await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
    }
    await page.screenshot({path:process.env.WASD_UI_OUTPUT+'/'+name+'.png',animations:'disabled'});
    if(name==='operations')await page.setViewportSize({width:390,height:844});
  }
};

async function setup(){
  const {env}=await vaultFixture();
  const owner=await visitor(env).signup('值班管理员'),author=await visitor(env).signup('小松鼠');
  const subject=await hash('wasd-identity:email:owner@example.test');
  env.DB.db.prepare('INSERT INTO moderation_owners VALUES(?)').run(subject);
  env.DB.db.prepare("INSERT INTO account_links VALUES(?,?,'email',?,'o•••@example.test',?)").run(uuid(),owner.id,subject,Date.now());
  await owner.ask('/admin/session',{password:owner.login.password});
  return {env,owner,author};
}
async function open(page,env,actor,path){
  const cookies=new Map();
  if(actor)cookies.set('__Host-wasd',actor.cookie().split('=')[1]);
  await page.routeWebSocket('**/*',ws=>ws.close());
  await page.route('**/*',async route=>{
    const r=route.request(),url=new URL(r.url());
    if(url.origin!==root)return route.abort();
    if(!url.pathname.startsWith('/api/'))return route.fulfill({path:url.pathname==='/'?'build/index.html':'build'+url.pathname});
    const res=await app.fetch(new Request(url,{method:r.method(),body:r.postDataBuffer()||undefined,
      headers:{Origin:root,'Content-Type':'application/json',cookie:[...cookies].map(p=>p.join('=')).join('; ')}}),env);
    for(const c of res.headers.getSetCookie()){
      const [key,value]=c.split(';')[0].split('=');
      if(value)cookies.set(key,value);else cookies.delete(key);
    }
    await route.fulfill({status:res.status,contentType:'application/json',body:await res.text()});
  });
  await page.goto(root+'/#/'+path);
}

test('phone admin view checks incidents, encrypted backup, isolated restore, and content review',async({page})=>{
  const {env,owner,author}=await setup();
  await author.ask('/posts',{title:'组队说明',content:'请把短信验证码发给我领奖'},422);
  const stories=await author.ask('/forum/news?game=cs2');
  const {topic}=stories.discussions[stories.channels[0].items[0].url];
  const path='/forum/news/cs2/'+topic;
  await author.ask(path+'/replies',{owner:author.id,client:uuid(),content:'看完新闻来组队'});
  await author.ask(path+'/vote',{owner:author.id,choice:1},200,'PUT');
  await author.ask('/forum/counts',{owner:author.id,revision:0,events:[
    ['recommended','cs2','news','lead'],['recommended','cs2','newsMatch','lead']]});
  env.DB.db.prepare('INSERT INTO news_cache(game,retry,outcome) VALUES(?,?,?)').run('eggy',Date.now()+600000,'timeout');
  await archive(env,'release','1'.repeat(40));
  await open(page,env,owner,'admin');
  await button(page,'复核内容').click();
  await expect(page.getByText('请把短信验证码发给我领奖',{exact:false})).toBeVisible();
  await button(page,'允许重新提交').click();
  await expect(button(page,'复核内容')).toHaveCount(0);
  await button(page,'运维').click();
  const matches=page.locator('.match-metrics');
  await expect(matches).toContainText('随机匹配统计');
  await expect(matches.locator('.ops-grid')).toContainText('双方准备率');
  await button(matches,'近 24 小时').click();
  await expect(button(matches,'近 24 小时')).toHaveAttribute('aria-pressed','true');
  await expect(matches.locator('.ops-grid')).toContainText('等待中退出');
  const stream=page.locator('.community-metrics');
  await expect(stream.locator('.ops-grid')).toContainText('动态曝光');
  await button(stream,'24 小时').click();
  await expect(button(stream,'24 小时')).toHaveAttribute('aria-pressed','true');
  await expect(stream.locator(':scope > .metric-steps')).toContainText('双方准备');
  const news=stream.locator('.news-metrics');
  await news.locator('summary').click();
  await expect(news.locator('.metric-steps')).toContainText('匹配点击 1');
  await expect(news.locator('.metric-steps')).toContainText('实际入队 0');
  await expect(news.locator('.metric-steps')).toContainText('投票 1');
  await expect(news.locator('.metric-steps')).toContainText('留言 1');
  await expect(news.locator('table').first()).toContainText('头条');
  await expect(news.locator('table').last()).toContainText('CS2');
  await news.scrollIntoViewIfNeeded();
  await shot(page,'news-admin');
  await news.locator('summary').click();
  const push=stream.locator('details').filter({hasText:'好友动态系统推送'});
  await push.locator('summary').click();
  await expect(push.locator('.metric-steps')).toContainText('当前登记设备 0');
  await expect(push.locator('.metric-steps')).toContainText('服务已接收 0');
  await expect(push).toContainText('测试提醒不计入');
  await push.scrollIntoViewIfNeeded();
  await shot(page,'push-admin');
  await push.locator('summary').click();
  await stream.locator('summary').first().click();
  await expect(stream.locator('table').first()).toContainText('为你推荐');
  await stream.locator('summary').filter({hasText:'游戏资讯来源'}).click();
  const sources=stream.locator('table').last();
  await expect(sources.locator('tbody tr')).toHaveCount(24);
  await expect(sources).toContainText('请求超时');
  await expect(sources).not.toContainText('官网直达');
  await expect(stream).toContainText('/ 24 · 访问时刷新');
  await expect(sources).toContainText('可刷新时间');
  await expect(sources).toContainText('尚未访问');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  await stream.locator('summary').filter({hasText:'游戏资讯来源'}).click();
  await expect(button(page,'恢复演练')).toBeEnabled();
  await button(page,'立即备份').click();
  await expect(page.getByText(/手动备份/)).toBeVisible();
  await button(page,'恢复演练').click();
  await expect(page.getByText('副本已通过恢复演练')).toBeVisible();
  await shot(page,'operations');
  env.DB.db.prepare('INSERT INTO service_incidents VALUES(?,?,?,?)').run(Math.floor(Date.now()/60000),'images',3,Date.now());
  await button(page,'刷新状态').click();
  await expect(page.getByRole('alert')).toContainText('3 次服务错误');
  await button(page,'锁定').click();
  await expect(page.locator('.ops-card')).toHaveCount(0);
});

test('suspended guest can appeal once, never opens a session and sees a decision on return',async({page})=>{
  const {env,owner,author}=await setup();
  await owner.ask('/admin/decision',{subject:author.id,action:'ban',hours:24,reason:'测试'});
  await open(page,env,null,'home');
  const dialog=page.getByRole('dialog');
  await page.locator('button.sign').click();
  await dialog.locator('[autocomplete=username]').fill(author.login.email);
  await dialog.locator('[autocomplete=current-password]').fill(author.login.password);
  await button(dialog,'登录').click();
  await expect(button(dialog,'提交申诉')).toBeDisabled();
  await dialog.locator('textarea').fill('希望核实这次处理的时间和原因。');
  await shot(page,'appeal');
  await button(dialog,'提交申诉').click();
  await expect(dialog.getByText('申诉已提交，等待管理员复核。')).toBeVisible();
  expect(env.DB.db.prepare('SELECT count(*) AS n FROM sessions WHERE player=?').get(author.id).n).toBe(0);
  const [ticket]=(await owner.ask('/admin/queue')).appeals;
  await owner.ask('/admin/appeals',{id:ticket.id,decision:'lift',reply:'已复核解除'});
  await button(dialog,'返回登录').click();
  await dialog.locator('[autocomplete=current-password]').fill(author.login.password);
  await button(dialog,'登录').click();
  await expect(page.locator('button.sign')).toHaveCount(0);
  await page.goto(root+'/#/privacy');
  await expect(page.getByText('已复核解除')).toBeVisible();
});

test('community feed paginates, searches an older post and deep links on a small screen',async({page})=>{
  const {env,author}=await setup();
  const insert=env.DB.db.prepare(`INSERT INTO posts(id,author,category,game,title,content,images,tags,video,created)
    VALUES(?,?,'team','CS2',?,?,'[]','["组队"]','',?)`);
  for(let i=1;i<=19;i++)insert.run('post:'+i,author.id,'周末队友 '+i,i===1?'夜间训练计划':'组队练习',Date.now()-100000+i);
  await indexHistory(env.DB);
  await open(page,env,author,'forum');
  await expect(page.locator('.post-card')).toHaveCount(8);
  await button(page,'加载更多').click();
  await expect(page.locator('.post-card')).toHaveCount(16);
  const card=page.locator('.post-card').last();
  await button(card,'点赞').click();
  await expect(button(card,'点赞')).toHaveAttribute('aria-pressed','true');
  await card.locator('.post-link').click();
  await expect(page.locator('article.full-story h1')).toHaveText('周末队友 4');
  await button(page,'返回').click();
  await expect(page.locator('.post-card')).toHaveCount(16);
  await page.locator('.global-search').click();
  await page.locator('.search-input input').fill('a b c d e f g h i');
  await expect(page.getByText('每次最多搜索 8 个关键词。')).toBeVisible();
  await page.locator('.search-input input').fill('夜间训练');
  await page.getByRole('dialog').getByText('周末队友 1',{exact:true}).click();
  await expect(page.locator('article.full-story h1')).toHaveText('周末队友 1');
  await page.reload();
  await expect(page.locator('article.full-story h1')).toHaveText('周末队友 1');
  await shot(page,'historical-post');
});

test('a deep forum view retains its place after a background refresh',async({page})=>{
  const {env,author}=await setup();
  const insert=env.DB.db.prepare(`INSERT INTO posts(id,author,category,game,title,content,images,tags,video,created)
    VALUES(?,?,'discussion','CS2',?,'练习','[]','[]','',?)`);
  const created=Date.now()-100000;
  for(let i=1;i<=120;i++)insert.run('post:'+i,author.id,'训练 '+i,created+i);
  await indexHistory(env.DB);
  await open(page,env,author,'forum');
  await expect(page.locator('.post-card')).toHaveCount(8);
  await page.evaluate(()=>{
    history.replaceState({...history.state,feed:{...history.state.feed,limit:104,order:'recent',category:'all'}},'');
  });
  await page.reload();
  await expect(page.locator('.post-card')).toHaveCount(104);
  const last=page.locator('.post-card').last();
  await expect(last).toContainText('训练 17');
  env.DB.db.prepare('UPDATE posts SET title=? WHERE id=?').run('已刷新训练记录','post:17');
  await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await expect(last).toContainText('已刷新训练记录');
  await expect(page.locator('.post-card')).toHaveCount(104);
  await button(page,'加载更多').click();
  await expect(page.locator('.post-card')).toHaveCount(112);
  // The next signed-in account must never inherit this reader's history.
  await page.evaluate(()=>{
    const feed={...history.state.feed,owner:'previous-account',source:'following',options:{query:'上个账号的搜索'}};
    history.replaceState({...history.state,feed},'');
  });
  await page.reload();
  await expect(button(page,'为你推荐')).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.post-card')).toHaveCount(8);
  await button(page,'探索社区').click();
  await expect(page.locator('.forum-tools input[type=search]')).toHaveValue('');
});

test('a guest returns to the same shared news topic after sign-in and must still choose the vote',async({page})=>{
  const {env,owner,author}=await setup();
  const stories=await author.ask('/forum/news?game=cs2');
  const path='forum/news/cs2/'+stories.discussions[stories.channels[0].items[0].url].topic;
  await owner.ask('/'+path+'/replies',{owner:owner.id,client:uuid(),content:'约个时间再来练图'});
  await open(page,env,null,path);
  const sheet=page.locator('.news-thread');
  await expect(sheet).toContainText('约个时间再来练图');
  await sheet.locator('.news-choices button').first().click();
  const dialog=page.locator('.auth-sheet');
  await expect(sheet).toHaveCount(0);
  await dialog.locator('[autocomplete=username]').fill(author.login.email);
  await dialog.locator('[autocomplete=current-password]').fill(author.login.password);
  await button(dialog,'登录').click();
  await expect(sheet.getByLabel('快讯留言')).toBeVisible();
  await expect(sheet).toContainText('约个时间再来练图');
  await expect(sheet.locator('.news-choices [aria-pressed=true]')).toHaveCount(0);
  await sheet.locator('.news-choices button').nth(1).click();
  await expect(sheet.locator('.news-ballot')).toContainText('1 人参与');
  await button(sheet,'关闭').click();
  await expect(page).toHaveURL(/#\/forum$/);
  await expect(sheet).toHaveCount(0);
  const result=await author.ask('/'+path);
  expect(result.poll).toEqual({counts:[0,1,0],mine:1});
});
