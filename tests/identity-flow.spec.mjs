import {TOTP,Secret} from 'otpauth';
import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {exportJWK,generateKeyPair,SignJWT} from 'jose';
import {Miniflare,convertV4MiniflareOptions} from '../deploy/node_modules/miniflare/dist/src/index.js';
import {migrate} from '../worker/managed-db.mjs';
import {migrations,planOf} from '../deploy/migrations.mjs';
import {localSafety} from '../deploy/check-safety.mjs';
import {site} from '../worker/release-format.mjs';

test.use({browserName:'chromium',launchOptions:{executablePath:process.env.WASD_CHROMIUM},
  locale:'zh-CN',serviceWorkers:'block',viewport:{width:390,height:844},reducedMotion:'reduce'});
const button=(p,name)=>p.getByRole('button',{name,exact:true});
const capture=async(p,name)=>{
  if(!process.env.WASD_UI_OUTPUT)return;
  await p.locator('.toast').waitFor({state:'hidden'});
  await p.screenshot({animations:'disabled',path:process.env.WASD_UI_OUTPUT+'/'+name+'.png'});
};

// The origin is the WebAuthn RP, but every request is handled in memory.
// A fresh test authenticator and a local Google fixture are discarded on exit.
test('quick Google, verified passkey creation, discoverable login, local password setup and removal',async({page,context})=>{
  const safety=localSafety();
  const clientId='123456789-browserfixture.apps.googleusercontent.com';
  const keys=await generateKeyPair('RS256');
  const jwk={...await exportJWK(keys.publicKey),kid:'fixture'};
  const {release}=JSON.parse(await readFile('dist/frontend.json','utf8'));
  const mf=new Miniflare(convertV4MiniflareOptions({cf:false,workers:[{
    name:'app',modules:true,scriptPath:'dist/api.mjs',compatibilityDate:'2026-06-01',
    d1Databases:{DB:'00000000-0000-4000-8000-000000000001'},kvNamespaces:{IMAGES:'f'.repeat(32)},
    bindings:{...safety.bindings,WASD_SLOT:'a',WASD_RELEASE:JSON.stringify(release),GOOGLE_CLIENT_ID:clientId,WASD_TOTP_KEY:'ac'.repeat(32)},
    outboundService:async req=>req.url==='https://challenges.cloudflare.com/turnstile/v0/siteverify'?
      safety.provider(req):req.url==='https://www.googleapis.com/oauth2/v3/certs'?
      Response.json({keys:[jwk]}):new Response(null,{status:503})
  }]}));
  const cdp=await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const {authenticatorId}=await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{
    protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,
    isUserVerified:true,automaticPresenceSimulation:true
  }});
  const cookies=new Map(),failures=[];
  const login=()=>page.locator('button.sign').click();
  const signOut=async()=>{
    await page.locator('button.menu-toggle').click();
    await page.locator('.flyout button.danger-text').click();
    await expect(page.locator('button.sign')).toBeVisible();
  };
  try{
    const db=await mf.getD1Database('DB');
    await migrate(db,planOf(await migrations()));
    await page.routeWebSocket('**/*',ws=>ws.close());
    await page.route('**/*',async route=>{
      const r=route.request(),u=new URL(r.url());
      if(r.url()==='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit')return route.fulfill({
        contentType:'text/javascript',body:`
          window.turnstile={remove(){},render(el,opts){
            if(opts.action!=='signup')throw Error('Wrong action');
            const b=document.createElement('button');
            b.innerText='安全验证（本地测试）';
            b.type='button';
            b.onclick=()=>{b.disabled=true;b.innerText='已通过安全验证（本地测试）';opts.callback('${safety.proof()}');};
            el.appendChild(b);
            return 'local';
          }};
        `});
      if(r.url()==='https://accounts.google.com/gsi/client')return route.fulfill({
        contentType:'text/javascript',body:`
          let options;
          window.google={accounts:{id:{initialize(o){options=o;},renderButton(el){
            const b=document.createElement('button');
            b.textContent='Google (local test)';
            b.type='button';
            b.onclick=async()=>{
              const o=options;
              const credential=await (await fetch('/local-google/'+o.nonce)).text();
              o.callback({credential});
            };
            el.appendChild(b);
          }}}};
        `});
      if(u.origin!==site)return route.abort();
      if(u.pathname.startsWith('/local-google/')){
        const credential=await new SignJWT({nonce:u.pathname.split('/').at(-1),sub:'browser-profile',email:'demo@example.test',email_verified:true})
          .setIssuer('https://accounts.google.com').setAudience(clientId).setIssuedAt().setExpirationTime('2m')
          .setProtectedHeader({alg:'RS256',kid:'fixture'}).sign(keys.privateKey);
        return route.fulfill({contentType:'text/plain',body:credential});
      }
      if(!u.pathname.startsWith('/api/'))return route.fulfill({path:u.pathname==='/'?'build/index.html':'build'+u.pathname});
      const res=await mf.dispatchFetch(u.href,{method:r.method(),body:r.postDataBuffer()||undefined,
        headers:{'Content-Type':'application/json',Origin:site,cookie:[...cookies].map(([k,v])=>k+'='+v).join('; ')}});
      for(const line of res.headers.getSetCookie()){
        const [key,value]=line.split(';')[0].split('=');
        if(value)cookies.set(key,value);else cookies.delete(key);
      }
      if(!res.ok)failures.push([u.pathname,res.status]);
      await route.fulfill({status:res.status,contentType:'application/json',body:await res.text()});
    });
    const google=()=>button(page,'Google (local test)').click();
    const dialog=page.getByRole('dialog');
    await page.goto(site+'/');
    await login();await google();
    const nickname=page.locator('[autocomplete=nickname]');
    await expect(nickname).toBeVisible();
    await expect(page.locator('input[type=password]')).toHaveCount(0);
    await button(page,'已有账号').click();
    const linkPassword=dialog.locator('input[type=password]');
    await expect(linkPassword).toHaveCount(1);
    await dialog.locator('[autocomplete=username]').fill('example_player');
    await linkPassword.fill('local-test-placeholder');
    await button(page,'已有账号').click();
    await expect(linkPassword).toHaveValue('local-test-placeholder');
    await page.route('**/api/1/session/finish',r=>r.fulfill({status:412,json:{}}),{times:1});
    await button(page,'绑定并登录').click();
    const factor=dialog.locator('[autocomplete=one-time-code]');
    await factor.fill('123456');
    await button(page,'新建账号').click();
    await button(page,'已有账号').click();
    await expect(factor).toHaveCount(0);
    await expect(linkPassword).toHaveValue('');
    await button(page,'新建账号').click();
    await nickname.fill('冬青');
    await expect(button(page,'创建账号并进入')).toBeDisabled();
    await button(page,'安全验证（本地测试）').click();
    await expect(button(page,'创建账号并进入')).toBeEnabled();
    await capture(page,'quick-signup');
    await button(page,'创建账号并进入').click();
    await expect(button(page,'冬青').first()).toBeVisible();
    const wasdNumber=await db.prepare('SELECT number FROM wasd_numbers WHERE player IS NOT NULL').first('number');
    expect(wasdNumber).toMatch(/^[1-9]\d{7}$/);
    await page.goto(site+'/#/security');
    await button(page,'添加密钥').click();
    await dialog.getByPlaceholder('例如，我的手机').fill('随身手机');
    await google();
    await button(dialog,'继续并创建').click();
    await expect(page.getByText('随身手机',{exact:true})).toBeVisible({timeout:9500});
    await capture(page,'passkeys');
    await button(page,'开启').click();
    await google();
    await button(dialog,'继续').click();
    const key=await dialog.locator('.factor-key code').innerText();
    const otp=new TOTP({secret:Secret.fromBase32(key)});
    await expect(dialog.locator('.factor-qr svg')).toBeVisible();
    await button(dialog,'继续').click();
    const codes=await dialog.locator('.recovery-set code').allInnerTexts();
    expect(codes).toHaveLength(8);
    for(const width of [320,390]){
      await page.setViewportSize({width,height:844});
      expect(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    }
    await expect(button(dialog,'验证并开启')).toBeDisabled();
    await dialog.getByRole('checkbox').check();
    await dialog.locator('[autocomplete=one-time-code]').fill(otp.generate());
    await button(dialog,'验证并开启').click();
    await expect(page.getByText('剩余 8 枚')).toBeVisible();
    await expect(page.getByText('已开启双重验证',{exact:true}).first()).toBeVisible();
    await capture(page,'guard-enabled');
    async function recover(i){
      await button(dialog,'改用恢复码').click();
      await dialog.locator('[autocomplete=one-time-code]').fill(codes[i]);
    }
    await signOut();await login();
    await button(dialog,'使用通行密钥登录').click();
    await expect(button(dialog,'验证并登录')).toBeDisabled();
    expect((await db.prepare('SELECT count(*) AS n FROM sessions').first()).n).toBe(0);
    await capture(page,'guard-login');
    await recover(0);
    await button(dialog,'验证并登录').click();
    await expect(button(page,'冬青').first()).toBeVisible();
    await signOut();await login();await google();
    await recover(1);
    await button(dialog,'验证并登录').click();
    await expect(button(page,'冬青').first()).toBeVisible();
    await page.goto(site+'/#/security');
    await expect(page.getByText('剩余 6 枚')).toBeVisible();
    await button(page.locator('.security-panel').filter({hasText:'身份验证器'}),'关闭').click();
    await google();
    await recover(2);
    await button(dialog,'关闭双重验证').click();
    await expect(button(page,'开启')).toBeVisible();
    expect((await db.prepare('SELECT used FROM passkeys').first()).used).toBeGreaterThan(0);
    await page.goto(site+'/#/security');
    await button(page,'设置密码').click();
    await dialog.locator('[autocomplete=username]').fill('first_name');
    const password=crypto.randomUUID();
    for(const field of await dialog.locator('input[type=password]').all())await field.fill(password);
    await google();
    await button(dialog,'设置账号密码').click();
    await expect(button(page,'修改密码')).toBeVisible();
    await button(page,'移除').click();
    await dialog.locator('[autocomplete=current-password]').fill(password);
    await button(dialog,'确认移除').click();
    await expect(page.getByText('随身手机',{exact:true})).toHaveCount(0);
    expect((await db.prepare('SELECT count(*) AS n FROM passkeys').first()).n).toBe(0);
    await signOut();await login();
    // The device still has its local copy. A key removed at WASD must no
    // longer authorize a session on that device.
    await button(dialog,'使用通行密钥登录').click();
    await expect(dialog.getByRole('alert')).toBeVisible();
    expect(failures.splice(0)).toEqual([['/api/1/session/passkey',403]]);
    expect((await db.prepare('SELECT count(*) AS n FROM sessions').first()).n).toBe(0);
    await dialog.locator('[autocomplete=username]').fill('first_name');
    await dialog.locator('[autocomplete=current-password]').fill(password);
    await button(dialog,'登录').click();
    await expect(button(page,'冬青').first()).toBeVisible();
    expect(failures).toEqual([]);
    expect((await db.prepare('SELECT count(*) AS n FROM players').first()).n).toBe(1);
    expect(await db.prepare('SELECT number FROM wasd_numbers WHERE player IS NOT NULL').first('number')).toBe(wasdNumber);
  }finally{
    if(failures.length)console.log('Local API results',failures);
    await cdp.send('WebAuthn.removeVirtualAuthenticator',{authenticatorId}).catch(()=>{});
    // Finish in-flight account refreshes before shutting down the local Worker.
    await page.goto('about:blank');
    await page.unrouteAll({behavior:'wait'});
    await mf.dispose();
  }
});
