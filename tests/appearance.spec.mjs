import {test,expect} from '@playwright/test';
import {localParty} from './duo-browser.mjs';
import {site} from '../worker/release-format.mjs';

test.setTimeout(90000);

const openDisplay=async p=>{
  await p.locator('.menu-toggle').click();
  await p.getByRole('button',{name:'外观与阅读',exact:true}).click();
  return p.getByRole('dialog',{name:'外观与阅读'});
};
const phone={viewport:{width:390,height:844},colorScheme:'light'};

test('display preferences persist, follow a changing system theme and keep a solid fallback', {tag:'@cross-browser'},async({browser})=>{
  await localParty(browser,async({visit})=>{
    const p=await visit({headers:{Origin:site}},'home',phone,false);
    const root=p.locator('html'),menu=p.locator('.menu-toggle');
    await expect(root).toHaveClass(/dark/);
    const d=await openDisplay(p);
    await d.getByRole('radio',{name:'跟随系统'}).check({timeout:4000});
    await expect(root).toHaveClass(/light/);
    await p.emulateMedia({colorScheme:'dark'});
    await expect(root).toHaveClass(/dark/);
    await d.getByRole('radio',{name:'150%'}).check();
    await d.getByRole('switch',{name:'减少透明效果'}).click();
    await p.keyboard.press('Escape');
    await expect(menu).toBeFocused();
    await p.reload();
    await expect(p.locator('.match-launch')).toBeVisible();
    await p.emulateMedia({colorScheme:'light'});
    await expect(root).toHaveClass(/light/);
    await expect(p.locator('meta[name=theme-color]')).toHaveAttribute('content','#ffffff');
    const filter=()=>p.locator('.top-inner nav').evaluate(el=>getComputedStyle(el,'::after').backdropFilter);
    expect(await filter()).toBe('none');
    await openDisplay(p);
    await expect(d.getByRole('switch',{name:'减少透明效果'})).toBeChecked();
    await expect(d.getByRole('radio',{name:'150%'})).toBeChecked();
    await d.getByRole('button',{name:'恢复默认'}).click();
    await expect(root).toHaveClass(/dark/);
    await expect(d.getByRole('radio',{name:'100%'})).toBeChecked();
    await d.getByRole('button',{name:'完成'}).click();
    await expect(menu).toBeFocused();
    if(await p.evaluate(()=>CSS.supports('backdrop-filter','blur(1px)')&&!matchMedia('(prefers-reduced-transparency: reduce)').matches)){
      expect(await filter()).toContain('blur');
    }
    await p.emulateMedia({contrast:'more'});
    if(await p.evaluate(()=>matchMedia('(prefers-contrast: more)').matches)){
      expect(await filter()).toBe('none');
    }
    await p.emulateMedia({contrast:'no-preference'});
    await p.locator('.menu-toggle').click();
    await p.getByRole('button',{name:'浅色模式'}).click();
    await p.emulateMedia({colorScheme:'dark'});
    await expect(root).toHaveClass(/light/);
  });
});

test('large text reflows on narrow screens, survives rotation and scales community reading', {tag:'@cross-browser'},async({browser})=>{
  await localParty(browser,async({a,b,host,guest,visit})=>{
    await Promise.all([a.close(),b.close()]);
    const content='今晚八点一起玩，欢迎新手。'+'WASD'.repeat(16);
    const {post}=await guest.ask('/posts',{gameName:'英雄联盟',type:'discussion',content});
    const p=await visit(host,'home',phone,false);
    const font=locator=>locator.evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
    const checkWidths=async selectors=>{
      const overflow=await p.evaluate(selectors=>[document.documentElement,...document.querySelectorAll(selectors)]
        .filter(el=>el.clientWidth>0&&el.scrollWidth>el.clientWidth+1)
        .map(el=>[el.tagName,el.className,el.clientWidth,el.scrollWidth]),selectors);
      expect(overflow).toEqual([]);
    };
    const d=await openDisplay(p);
    for(const size of [100,120,150,200]){
      await d.getByRole('radio',{name:size+'%'}).check();
      expect(await font(d.locator('.type-sample'))).toBeCloseTo(16*size/100,1);
    }
    await p.setViewportSize({width:844,height:390});
    const done=d.getByRole('button',{name:'完成'});
    await expect(done).toBeInViewport({ratio:1});
    await done.click();
    await p.setViewportSize({width:320,height:568});
    await p.locator('.hub-tile').first().click();
    const key='.top-inner,.quick-match,.quick-summary,.quick-voice,.match-launch,.match-privacy,.game-strip strong,.section-line,.hub-sheet,.pref-actions';
    for(const language of ['zh-CN','en','zh-TW']){
      await p.evaluate(lang=>{localStorage.language=lang},language);
      await p.reload();
      await expect(p.locator('html')).toHaveAttribute('lang',language);
      await expect(p.locator('.quick-match .hub-tile').first()).toBeVisible();
      await checkWidths(key);
      await p.locator('.quick-summary').click();
      await expect(p.locator('.pref-actions .solid')).toBeInViewport({ratio:1});
      await checkWidths(key);
      await p.keyboard.press('Escape');
    }
    await p.evaluate(id=>{location.hash='#/post/'+id},post.id);
    const copy=p.locator('.full-story .story-copy');
    await expect(copy).toHaveText(content);
    expect(await font(copy)).toBeCloseTo(32,1);
    await checkWidths('.top-inner,.full-story,.story-copy');
    await p.locator('nav .nav-item').nth(2).click();
    await expect(p.locator('.stream-bar')).toBeVisible();
    const headline=p.locator('.news-row strong').first();
    await expect(headline).toBeVisible();
    expect(await font(headline)).toBeGreaterThanOrEqual(32);
    const preview=p.locator('.post-link p').filter({hasText:content}).first();
    await expect(preview).toBeVisible();
    expect(await font(preview)).toBeCloseTo(32,1);
    await checkWidths('.stream-bar,.news-row,.news-question,.news-row strong,.post-link');
  });
});
