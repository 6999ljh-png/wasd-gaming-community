import {test,expect,chromium} from '@playwright/test';
import {btn,fits,localParty,shot} from './duo-browser.mjs';

test.use({browserName:'webkit',actionTimeout:12500});
test.setTimeout(95000);
const sheet=p=>p.locator('.push-sheet');
const viewer=p=>p.locator('.story-viewer');
const jump=(p,to)=>p.evaluate(path=>location.hash='#/'+path,to);
const signal=(p,type)=>p.evaluate(t=>navigator.serviceWorker.dispatchEvent(new MessageEvent('message',{data:{type:t}})),type);
const setup=async(p,{permission='default',install=true,lang='zh-CN',allow=true}={})=>{
  const keys=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
  const p256dh=Buffer.from(await crypto.subtle.exportKey('raw',keys.publicKey)).toString('base64url');
  const auth=Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url');
  const sub={keys:{auth,p256dh},endpoint:'https://web.push.apple.com/'+crypto.randomUUID()};
  await p.addInitScript(({sub,permission,install,lang,allow})=>{
    localStorage.setItem('language',lang);
    window.requests=0;window.unsubscribed=0;window.closedTags=[];
    Object.defineProperty(navigator,'standalone',{configurable:true,value:install});
    Object.defineProperty(window,'PushManager',{configurable:true,value:class{}});
    Object.defineProperty(window,'Notification',{configurable:true,value:{
      permission,requestPermission:async()=>{
        window.requests++;
        return window.Notification.permission=allow?'granted':'denied';
      }
    }});
    let subscription=null;
    const registration={
      active:{postMessage:(data,ports)=>{if(data.type==='wasd-story-support')ports[0].postMessage('stories-v1');}},
      pushManager:{
        getSubscription:async()=>subscription,
        subscribe:async options=>{
          if(!options.userVisibleOnly||!(options.applicationServerKey instanceof Uint8Array))throw Error('options');
          return subscription={options,endpoint:sub.endpoint,toJSON:()=>sub,unsubscribe:()=>window.unsubscribed++};
        }
      },
      getNotifications:async()=>['wasd-stories','wasd-duo','wasd-story-test'].map(tag=>({tag,close:()=>window.closedTags.push(tag)}))
    };
    const sw=Object.assign(new EventTarget(),{
      register:async()=>registration,getRegistration:async()=>registration
    });
    Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:sw});
  },{sub,permission,install,lang,allow});
  await p.reload();
};
const published='周末在海岛集合，来一起开黑吧！';
const send=async(host,guest)=>host.ask('/forum/stories',{owner:host.id,content:published,scope:'selected',
  viewers:[guest.id],gameName:'CS2',studioKey:crypto.randomUUID()});

test('an installed phone opts in, saves quiet hours, sends a test, receives a real local alarm and can disable independently',async({browser})=>{
  const pushes=[];
  await localParty(browser,async({b,guest,host,db})=>{
    await setup(b);
    await btn(b,'通知').click();
    await btn(b,'好友动态推送').click();
    const dialog=sheet(b),hours=dialog.getByRole('switch',{name:'夜间免打扰'});
    await expect(btn(dialog,'开启本机推送')).toBeEnabled();
    await expect(hours).toBeChecked();
    expect(await b.evaluate(()=>window.requests)).toBe(0);
    await fits(b);
    await shot(b,'push-settings');
    await btn(dialog,'开启本机推送').click();
    await expect(dialog.getByText('已开启',{exact:true})).toBeVisible();
    expect(await b.evaluate(()=>window.requests)).toBe(1);
    await shot(b,'push-on');
    await dialog.getByLabel('开始').fill('08:00');
    await expect(btn(dialog,'保存设置')).toBeDisabled();
    await dialog.getByLabel('开始').fill('22:30');
    await btn(dialog,'保存设置').click();
    await expect(dialog.getByText('推送设置已保存')).toBeVisible();
    expect((await guest.ask('/forum/story-push')).devices[0].quiet).toEqual({start:1350,end:480});
    await shot(b,'push-quiet');
    await hours.click();
    await btn(dialog,'保存设置').click();
    await expect(btn(dialog,'保存设置')).toHaveCount(0);
    await btn(dialog,'发送测试提醒').click();
    await expect(dialog.getByText('推送服务已接收，请查看系统通知。')).toBeVisible();
    expect(pushes.map(x=>x.topic)).toEqual(['wasd-story-test']);
    await expect(dialog.getByRole('button',{name:/发送测试提醒/})).toBeDisabled();
    await shot(b,'push-test');
    await btn(dialog,'关闭').click();
    await expect(dialog).toHaveCount(0);
    const first=await send(host,guest);
    const record=async sql=>(await db.prepare(sql).first()).n;
    await expect.poll(()=>record('SELECT count(*) n FROM story_push_jobs')).toBe(1);
    await host.ask('/posts',{content:'今晚还有人来吗？'});
    await expect.poll(()=>record('SELECT count(*) n FROM story_push_jobs')).toBe(2);
    // Real Durable Object alarm and Worker WebCrypto, with a local provider.
    await expect.poll(()=>pushes.length,{timeout:35000,intervals:[500,1000]}).toBe(2);
    expect(pushes[1].topic).toBe('wasd-stories');
    for(const p of pushes){
      expect(p.encoding).toBe('aes128gcm');
      expect(p.authorization).toBe(true);
      expect(p.body.length).toBeGreaterThan(100);
      expect(p.body.length).toBeLessThanOrEqual(4096);
      expect(p.body.includes(first.id)||p.body.includes(published)).toBe(false);
    }
    await expect.poll(()=>record('SELECT count(*) n FROM story_push_jobs')).toBe(0);
    expect(await record('SELECT sum(accepted) n FROM story_push_counts')).toBe(1);
    await signal(b,'wasd-open-stories');
    await expect(viewer(b)).toContainText(published);
    await shot(b,'push-unread');
    await btn(viewer(b),'关闭动态').click();
    await signal(b,'wasd-story-settings');
    await expect(btn(dialog,'发送测试提醒')).toBeVisible();
    await btn(dialog,'关闭本机推送').click();
    await expect(btn(dialog,'开启本机推送')).toBeEnabled();
    expect((await guest.ask('/forum/story-push')).devices).toHaveLength(0);
    expect(await b.evaluate(()=>window.unsubscribed)).toBe(0);
    expect(await b.evaluate(()=>window.closedTags)).not.toContain('wasd-duo');
    await btn(dialog,'开启本机推送').click();
    await expect(btn(dialog,'发送测试提醒')).toBeEnabled();
    expect(await b.evaluate(()=>window.requests)).toBe(1);
  },{onPush:async request=>{
    pushes.push({topic:request.headers.get('Topic'),encoding:request.headers.get('Content-Encoding'),
      authorization:request.headers.get('Authorization')?.startsWith('vapid t='),body:Buffer.from(await request.arrayBuffer())});
    return new Response(null,{status:201});
  }});
});

test('Safari installation, permission refusals, opt-out and stale subscriptions never auto-prompt',async({browser})=>{
  await localParty(browser,async({b,guest,visit})=>{
    const safari=await visit(guest,'privacy/stories',{userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1'});
    await setup(safari,{install:false});
    await expect(sheet(safari)).toContainText('添加到主屏幕');
    await fits(safari);
    await shot(safari,'push-ios');
    expect(await safari.evaluate(()=>window.requests)).toBe(0);
    await setup(b,{allow:false});
    await jump(b,'privacy/stories');
    await btn(sheet(b),'开启本机推送').click();
    await expect(sheet(b)).toContainText('通知权限已关闭');
    await shot(b,'push-blocked');
    await btn(sheet(b),'重新检查').click();
    expect(await b.evaluate(()=>window.requests)).toBe(1);
    expect((await guest.ask('/forum/story-push')).devices).toHaveLength(0);
    await btn(sheet(b),'关闭').click();
    const privacy=b.locator('.story-settings');
    await btn(privacy,'关闭提醒').click();
    await expect(btn(privacy,'关闭提醒')).toHaveAttribute('aria-pressed','true');
    const other=await visit(guest,'privacy/stories');
    await setup(other);
    await expect(btn(sheet(other),'开启本机推送')).toBeDisabled();
    await expect(sheet(other)).toContainText('请先在好友动态中选择提醒范围');
    expect(await other.evaluate(()=>window.requests)).toBe(0);
  });
});

test('cold opens filter already read, withdrawn and muted stories, and warm taps wait for an active draft',async({browser})=>{
  await localParty(browser,async({b,host,guest,visit})=>{
    const first=await send(host,guest);
    await guest.ask('/forum/stories/read',{owner:guest.id,ids:[first.id]},'PUT');
    const gone=await send(host,guest);
    await host.ask('/forum/stories/'+gone.id,{owner:host.id},'DELETE');
    const {post}=await host.ask('/posts',{content:'这一局精彩配合，只打开这一条。'});
    const cold=await visit(guest,'forum/unread');
    await expect(viewer(cold)).toContainText(post.content);
    await expect(viewer(cold).locator('.story-track>span')).toHaveCount(1);
    await expect.poll(async()=>(await guest.ask('/friends')).stories.items.find(i=>i.id===post.id)?.seen).toBe(1);
    await btn(viewer(cold),'关闭动态').click();
    await expect(cold).toHaveURL(/#\/forum$/);
    await guest.ask('/forum/stories/options',{owner:guest.id,revision:0,peer:host.id,mode:'quiet',limited:false},'PUT');
    await send(host,guest);
    await jump(cold,'forum/unread');
    await expect(cold.locator('.toast')).toContainText('暂无新的好友动态');
    await expect(viewer(cold)).toHaveCount(0);
    await guest.ask('/forum/stories/options',{owner:guest.id,revision:1,peer:host.id,mode:'normal',limited:false},'PUT');
    await setup(b);
    await jump(b,'forum');
    await btn(b,'快速发动态').click();
    const draft=b.locator('.moment-editor textarea');
    await draft.fill('保留这行未发的文字');
    await signal(b,'wasd-open-stories');
    await expect(draft).toHaveValue('保留这行未发的文字');
    await expect(viewer(b)).toHaveCount(0);
    await btn(b,'收起草稿').click();
    await expect(viewer(b)).toContainText(published);
    await btn(viewer(b),'关闭动态').click();
    await btn(b,'快速发动态').click();
    await expect(draft).toHaveValue('保留这行未发的文字');
  });
});

test('desktop Chromium and Android layout keep device controls readable in English and Traditional Chinese',async()=>{
  const desktop=await chromium.launch({executablePath:process.env.WASD_CHROMIUM});
  try{
    await localParty(desktop,async({b,guest,visit})=>{
      await setup(b,{lang:'zh-TW'});
      await jump(b,'privacy/stories');
      await expect(btn(sheet(b),'開啟本機推播')).toBeVisible();
      await fits(b);
      const tab=await visit(guest,'privacy/stories',{isMobile:false,hasTouch:false,viewport:{width:1280,height:830}});
      await setup(tab,{lang:'en'});
      await expect(btn(sheet(tab),'Enable on this device')).toBeVisible();
      await shot(tab,'push-desktop');
      await fits(tab);
      expect(await tab.evaluate(()=>window.requests)).toBe(0);
    });
  }finally{await desktop.close();}
});

test('second phone removes a remote device without removing itself and a reset subscription requires an explicit reconnect',async({browser})=>{
  await localParty(browser,async({b,guest,visit,host})=>{
    const second=await guest.anotherSession();
    const other=await visit(second,'privacy/stories',{timezoneId:'Asia/Shanghai'});
    await setup(b);
    await jump(b,'privacy/stories');
    await btn(sheet(b),'开启本机推送').click();
    await expect(btn(sheet(b),'发送测试提醒')).toBeVisible();
    await setup(other);
    await expect(sheet(other).locator('.push-others')).toContainText('其他设备');
    await btn(sheet(other),'开启本机推送').click();
    await expect(btn(sheet(other),'发送测试提醒')).toBeVisible();
    await expect(sheet(other)).toContainText('Asia/Shanghai');
    const result=await guest.ask('/forum/story-push');
    expect(result.devices.length).toBe(2);
    expect(result.devices[1].fingerprint).toBeNull();
    expect((await host.ask('/forum/story-push')).devices).toEqual([]);
    await fits(other);
    await shot(other,'push-devices');
    await btn(sheet(other),'关闭推送').click();
    await btn(sheet(other),'取消').click();
    expect((await guest.ask('/forum/story-push')).devices.length).toBe(2);
    await btn(sheet(other),'关闭推送').click();
    await btn(sheet(other),'确认关闭').click();
    await expect(sheet(other).locator('.push-others')).toHaveCount(0);
    await expect(btn(sheet(other),'发送测试提醒')).toBeVisible();
    await b.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await expect(btn(sheet(b),'开启本机推送')).toBeVisible();
    await expect(sheet(b).getByText('已开启，可以发送测试提醒了。')).toHaveCount(0);
    expect(await b.evaluate(()=>window.unsubscribed)).toBe(0);
    await other.reload();
    await expect(btn(sheet(other),'重新连接')).toBeEnabled();
    expect(await other.evaluate(()=>window.requests)).toBe(0);
    await btn(sheet(other),'重新连接').click();
    await expect(btn(sheet(other),'发送测试提醒')).toBeVisible();
    expect(await other.evaluate(()=>window.requests)).toBe(1);
    expect((await second.ask('/forum/story-push')).devices.length).toBe(1);
  });
});
