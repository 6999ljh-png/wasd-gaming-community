import { saveImage, imageData, collectImages } from './images.mjs';
import { body, id, member, media, rate, requireThat } from './db.mjs';
const types={jpg:'image/jpeg',png:'image/png',gif:'image/gif',webp:'image/webp'};
const signature=(raw,ext)=>{
  if(ext==='jpg')return raw.startsWith('\xff\xd8\xff');
  if(ext==='png')return raw.startsWith('\x89PNG\r\n\x1a\n') && raw.slice(12,16)==='IHDR';
  if(ext==='gif')return ['GIF87a','GIF89a'].includes(raw.slice(0,6));
  return raw.startsWith('RIFF') && raw.slice(8,12)==='WEBP';
};
export function mountUploads(app,root) {
  app.post('/upload/:kind',async c=>{
    const uid=member(c),db=c.env.DB;
    requireThat(['post-image','avatar'].includes(c.req.param('kind')),404);
    const {image}=await body(c);
    const match=typeof image==='string' && /^data:image\/(jpeg|png|gif|webp);base64,/.exec(image);
    requireThat(match);
    const ext=match[1]==='jpeg'?'jpg':match[1];
    let raw;
    try { raw=atob(image.slice(match[0].length)); } catch {requireThat(false);}
    requireThat(raw.length>=20 && raw.length<=5*1024*1024 && signature(raw,ext));
    const buffer=new Uint8Array(raw.length);
    for(let i=0;i<buffer.length;i++) buffer[i]=raw.charCodeAt(i);
    await rate(db,'upload/'+uid,30,3600000);
    await rate(db,'daily/'+uid,80,86400000);
    const path='/media/'+id()+'.'+ext;
    await saveImage(c.env,path,buffer,uid);
    await collectImages(c.env);
    return c.json({success:true,url:path});
  });
  root.get('/media/:key',async c=>{
    const url=c.req.path;
    requireThat(media(url),404);
    const item=await imageData(c.env,url);
    requireThat(item,404);
    return new Response(item,{headers:{
      'Content-Type':types[url.split('.').at(-1)],'Cache-Control':'private, no-store',
      'Content-Security-Policy':"default-src 'none'; sandbox",
      'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'
    }});
  });
}
