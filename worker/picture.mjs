// Keep compressed pixels and animation frames, discard EXIF / GPS, XMP,
// comments, thumbnails, application-specific data and unparsed trailing data.
// All offsets are validated before copying. These are container checks, not a
// full pixel decoder. Never inflate untrusted image data inside the Worker.
import { requireThat as check } from './db.mjs';

function dimensions(w,h,legacy) {
  check(w>0&&h>0&&(legacy||w<=10000&&h<=10000&&w*h<=36000000));
}
function join(parts) {
  const out=new Uint8Array(parts.reduce((sum,part)=>sum+part.length,0));
  let at=0;
  for(const part of parts) {out.set(part,at);at+=part.length;}
  return out;
}
const tag=(bytes,start,n=4)=>String.fromCharCode(...bytes.subarray(start,start+n));
const le24=(bytes,i)=>bytes[i]+bytes[i+1]*256+bytes[i+2]*65536;

function png(src,view,legacy) {
  check(tag(src,0,8)==='\x89PNG\r\n\x1a\n');
  const parts=[src.subarray(0,8)];
  let data=false;
  for(let i=8,count=0;i+12<=src.length&&count++<16384;) {
    const len=view.getUint32(i),type=tag(src,i+4),end=i+12+len;
    check(end<=src.length);
    if(i===8) {
      check(type==='IHDR'&&len===13);
      dimensions(view.getUint32(i+8),view.getUint32(i+12),legacy);
    } else check(type!=='IHDR');
    if(type==='IDAT'&&len>0) data=true;
    if(['IHDR','IDAT','PLTE','IEND','sRGB','gAMA','tRNS','cHRM','bKGD','acTL','fcTL','fdAT'].includes(type)) {
      parts.push(src.subarray(i,end));
    }
    if(type==='IEND') {check(data&&len===0);return join(parts);}
    i=end;
  }
  check(false);
}

// Retain only the 1..8 display orientation in a newly built, fixed-size IFD.
// No source offsets, strings or additional EXIF entries are copied.
function orientation(segment) {
  if(segment.length<28||tag(segment,0,6)!=='Exif\0\0')return;
  const v=new DataView(segment.buffer,segment.byteOffset+6,segment.length-6);
  const le=v.getUint16(0)===0x4949;
  if(v.getUint16(2,le)!==42)return;
  const offset=v.getUint32(4,le);
  if(offset+2>v.byteLength)return;
  for(let i=0,limit=Math.min(v.getUint16(offset,le),256);i<limit;i++) {
    const p=offset+2+12*i;
    if(p+12>v.byteLength)return;
    if(v.getUint16(p,le)!==274||v.getUint16(p+2,le)!==3||v.getUint32(p+4,le)!==1)continue;
    const n=v.getUint16(p+8,le);
    if(n>=2&&n<=8)return Uint8Array.of(255,225,0,34,69,120,105,102,0,0,77,77,0,42,0,0,0,8,
      0,1,1,18,0,3,0,0,0,1,0,n,0,0,0,0,0,0);
  }
}
function jpeg(src,view,legacy) {
  check(view.getUint16(0)===0xffd8);
  const parts=[src.subarray(0,2)];
  let frame=false,scan=false,rotation;
  for(let i=2,count=0;i<src.length&&count++<8192;) {
    check(src[i]===255);
    while(src[i]===255)i++;
    const marker=src[i++],start=i-2;
    if(marker===0xd9) {
      check(frame&&scan);
      parts.push(src.subarray(start,i));
      return join(parts);
    }
    check(i+2<=src.length);
    const n=view.getUint16(i),end=i+n;
    check(n>=2&&end<=src.length);
    if(marker>=0xe0&&marker<=0xef||marker===0xfe) {
      if(marker===0xe1&&!rotation){
        rotation=orientation(src.subarray(i+2,end));
        if(rotation)parts.push(rotation);
      }
      i=end;
      continue;
    }
    if([0xc0,0xc1,0xc2,0xc3,0xc9,0xca].includes(marker)){
      check(n>=8);
      dimensions(view.getUint16(i+5),view.getUint16(i+3),legacy);
      frame=true;
    }
    i=end;
    if(marker===0xda) {
      check(frame);
      scan=true;
      while(i<src.length){
        i=src.indexOf(255,i);
        check(i>=0&&i+1<src.length);
        const code=src[i+1];
        if(code!==0&&(code<0xd0||code>0xd7))break;
        i+=2;
      }
    }
    parts.push(src.subarray(start,i));
  }
  check(false);
}
function gif(src,view,legacy) {
  check(['GIF87a','GIF89a'].includes(tag(src,0,6)));
  dimensions(view.getUint16(6,true),view.getUint16(8,true),legacy);
  const palette=flags=>flags&128?6<<(flags&7):0;
  let i=13+palette(src[10]),frames=0;
  const parts=[src.subarray(0,i)];
  while(i<src.length&&parts.length<8192) {
    const start=i,kind=src[i++];
    let keep=false;
    if(kind===59) {
      check(frames);
      parts.push(src.subarray(start,i));
      return join(parts);
    }
    if(kind===44) {
      check(i+10<src.length);
      dimensions(view.getUint16(i+4,true),view.getUint16(i+6,true),legacy);
      i+=10+palette(src[i+8]);
      frames++;
      keep=true;
    } else {
      check(kind===33);
      const label=src[i++];
      keep=label===249&&src[i]===4&&src[i+5]===0||
        label===255&&src[i]===11&&tag(src,i+1,11)==='NETSCAPE2.0'&&src[i+12]===3&&src[i+16]===0;
    }
    while(i<src.length&&src[i]!==0)i+=src[i]+1;
    check(i<src.length);
    i++;
    if(keep)parts.push(src.subarray(start,i));
  }
  check(false);
}
function webp(src,view,legacy) {
  const size=view.getUint32(4,true)+8;
  check(tag(src,0)==='RIFF'&&tag(src,8)==='WEBP'&&size<=src.length);
  const parts=[src.subarray(0,12)];
  let frame=false,extended=false;
  for(let i=12,count=0;i<size;){
    check(++count<8192&&i+8<=size);
    const type=tag(src,i),len=view.getUint32(i+4,true),j=i+8,end=j+len+(len%2);
    check(end<=size);
    if(type==='VP8X') {
      check(len===10&&i===12);
      dimensions(1+le24(src,j+4),1+le24(src,j+7),legacy);
      const chunk=src.slice(i,end);
      chunk[8]&=0x12; // alpha and animation, no EXIF/XMP/ICC flags
      parts.push(chunk);
      extended=true;
    } else if(['VP8 ','VP8L','ALPH','ANIM','ANMF'].includes(type)) {
      if(type==='VP8 ') {
        check(len>=10&&tag(src,j+3,3)==='\x9d\x01\x2a');
        dimensions(view.getUint16(j+6,true)&16383,view.getUint16(j+8,true)&16383,legacy);
        frame=true;
      }
      if(type==='VP8L') {
        check(len>=5&&src[j]===47);
        const bits=view.getUint32(j+1,true);
        dimensions(1+(bits&16383),1+((bits>>>14)&16383),legacy);
        frame=true;
      }
      if(type==='ANMF') {
        check(extended&&len>=24);
        dimensions(1+le24(src,j+6),1+le24(src,j+9),legacy);
        let pos=j+16,pixels=false;
        while(pos<j+len){
          check(pos+8<=j+len);
          const child=tag(src,pos);
          check(!pixels&&['ALPH','VP8 ','VP8L'].includes(child));
          pixels=child!=='ALPH';
          const n=view.getUint32(pos+4,true);
          pos+=8+n+n%2;
        }
        check(pixels&&pos===j+len);
        frame=true;
      }
      parts.push(src.subarray(i,end));
    }
    i=end;
  }
  check(frame);
  const out=join(parts);
  new DataView(out.buffer).setUint32(4,out.length-8,true);
  return out;
}
export function stripMetadata(src,ext,legacy=false) {
  check(src.length>=20&&['jpg','png','webp','gif'].includes(ext));
  const view=new DataView(src.buffer,src.byteOffset,src.byteLength);
  return ({jpg:jpeg,png,gif,webp})[ext](src,view,legacy);
}
