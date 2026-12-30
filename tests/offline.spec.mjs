import {test,expect} from '@playwright/test';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {frontend} from '../worker/frontend.mjs';

test.use({serviceWorkers:'allow'});
test('offline navigation reconnects to the original URL under production headers',{tag:'@cross-browser'},async({page})=>{
  // Let the real service worker install and fetch its offline assets. Route
  // interception alone does not cover requests made by the worker itself.
  const {files,release}=JSON.parse(await readFile('dist/frontend.json','utf8'));
  const env={ASSETS:{fetch:async req=>{
    const path=new URL(req.url).pathname;
    if(path==='/index.html')return new Response('<h1>Online</h1>');
    return files[path]?new Response(Buffer.from(files[path],'base64')):new Response(null,{status:404});
  }}};
  let online=true;
  const server=createServer(async(req,res)=>{
    if(!online)return req.socket.destroy();
    const response=await frontend(new Request(new URL(req.url,origin)),env,release.commit);
    res.writeHead(response.status,Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  try{
    const url=origin+'/?source=offline#/lobby';
    await page.goto(url);
    await page.evaluate(async()=>{
      const old=await caches.open('wasd-offline-online-v1');
      await old.put('/offline.html',new Response('Old offline page'));
      await caches.open('other-application-data');
      await navigator.serviceWorker.register('/service-worker.js');
      await navigator.serviceWorker.ready;
    });
    // A controller can be present while an older worker still owns the page.
    await expect.poll(()=>page.evaluate(async()=>{
      const keys=await caches.keys();
      return navigator.serviceWorker.controller?.state==='activated' &&
        !keys.includes('wasd-offline-online-v1') && !!(await caches.match('/offline.js'));
    })).toBe(true);
    online=false;
    await page.reload();
    const retry=page.getByRole('button',{name:'重新连接'});
    await expect(retry).toBeVisible();
    online=true;
    await retry.click();
    await expect(page.getByRole('heading')).toHaveText('Online');
    await expect(page).toHaveURL(url);
    expect(await page.evaluate(()=>caches.keys())).toContain('other-application-data');
  }finally{
    server.closeAllConnections();
    server.close();
  }
});
