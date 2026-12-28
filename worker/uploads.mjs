import { prepareClip,serveClip } from './clip.mjs';
import { saveImage, imageData, collectImages } from './images.mjs';
import { getCookie } from 'hono/cookie';
import { body, clipPath, hash, id, member, media, rate, requireThat } from './db.mjs';
const types={jpg:'image/jpeg',png:'image/png',gif:'image/gif',webp:'image/webp'};
import { stripMetadata } from './picture.mjs';
export function mountUploads(app,root) {
  app.post('/upload/clip',async c=>{
    const uid=member(c),db=c.env.DB;
    await rate(db,'clip/'+uid,3,3600000);
    await rate(db,'clip-day/'+uid,8,86400000);
    const {bytes,seconds}=prepareClip(new Uint8Array(await c.req.arrayBuffer()));
    const url='/media/'+id()+'.mp4';
    await collectImages(c.env);
    await saveImage(c.env,url,bytes,uid);
    return c.json({success:true,url,seconds});
  });
  app.post('/upload/:kind',async c=>{
    const uid=member(c),db=c.env.DB;
    requireThat(['post-image','avatar'].includes(c.req.param('kind')),404);
    const {image}=await body(c);
    const match=typeof image==='string' && /^data:image\/(jpeg|png|gif|webp);base64,/.exec(image);
    requireThat(match);
    const ext=match[1]==='jpeg'?'jpg':match[1];
    let raw;
    try { raw=atob(image.slice(match[0].length)); } catch {requireThat(false);}
    requireThat(raw.length>=20 && raw.length<=5*1024*1024);
    const buffer=new Uint8Array(raw.length);
    for(let i=0;i<buffer.length;i++) buffer[i]=raw.charCodeAt(i);
    await rate(db,'upload/'+uid,30,3600000);
    await rate(db,'daily/'+uid,80,86400000);
    const path='/media/'+id()+'.'+ext;
    await saveImage(c.env,path,stripMetadata(buffer,ext),uid);
    await collectImages(c.env);
    return c.json({success:true,url:path});
  });
  root.get('/media/:key',async c=>{
    const url=c.req.path;
    requireThat(media(url)||clipPath(url),404);
    const token=getCookie(c,'__Host-wasd');
    const item=await imageData(c.env,url,token?await hash(token):'');
    requireThat(item,404);
    if(clipPath(url))return serveClip(item,c.req.header('range'));
    return new Response(stripMetadata(new Uint8Array(item),url.split('.').at(-1),true),{headers:{
      'Content-Type':types[url.split('.').at(-1)],'Cache-Control':'private, no-store',
      'Content-Security-Policy':"default-src 'none'; sandbox",
      'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'
    }});
  });
}
