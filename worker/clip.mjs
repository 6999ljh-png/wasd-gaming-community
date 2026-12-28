import {requireThat} from './db.mjs';

export const clipLimit=16*1024*1024;
const invalid=ok=>requireThat(ok,415);
const hidden=new Set(['udta','meta','uuid','free','skip','wide','loci','XMP_','©xyz']);

// Accept a small, progressive subset of ISO BMFF. Parse only fixed-depth
// paths, count every box and bound tables before walking them. Keep offsets
// intact by replacing optional metadata containers with empty free space.
// This checks the container and track descriptions, not decoded frames.
export function prepareClip(bytes){
  requireThat(bytes.length<=clipLimit,413);
  invalid(bytes.length>=128);
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const u32=i=>view.getUint32(i);
  const u64=i=>Number(view.getBigUint64(i));
  const tag=i=>String.fromCharCode(...bytes.subarray(i,i+4));
  let budget=2048;
  function boxes({start=0,end=bytes.length}={},offset=0){
    let at=start+offset;
    const list=[];
    invalid(at<=end);
    while(at<end){
      invalid(--budget>=0&&at+8<=end);
      const type=tag(at+4),n=u32(at),header=n===1?16:8;
      invalid(at+header<=end);
      const size=n===1?u64(at+8):n===0?end-at:n;
      invalid(size>=header&&size<=end-at);
      if(hidden.has(type)){
        bytes.set([102,114,101,101],at+4);
        bytes.fill(0,at+header,at+size);
      }else list.push({type,start:at+header,end:at+size});
      at+=size;
    }
    return list;
  }
  function one(list,name,min=0){
    const found=list.filter(box=>box.type===name);
    invalid(found.length===1&&found[0].end-found[0].start>=min);
    return found[0];
  }
  function timing(box){
    const {start,end}=box,v=bytes[start];
    invalid(v<=1&&end-start>=(v?32:20));
    const time=start+(v?20:12);
    bytes.fill(0,start+4,time); // recording and modification timestamps
    const scale=u32(time),duration=v?u64(time+4):u32(time+4);
    invalid(scale>0&&duration>0&&duration/scale<=90+(box.type==='mdhd'?0.5:0));
    return {scale,duration};
  }
  const top=boxes();
  invalid(tag(4)==='ftyp'&&top.every(b=>['ftyp','moov','mdat'].includes(b.type)));
  const brand=one(top,'ftyp',8);
  invalid(['isom','iso2','iso4','iso5','iso6','avc1','mp41','mp42','M4V ','MSNV'].includes(tag(brand.start)));
  const data=one(top,'mdat',16);
  const movie=boxes(one(top,'moov'));
  const time=timing(one(movie,'mvhd',100));
  const tracks=movie.filter(b=>b.type==='trak');
  invalid(tracks.length>=1&&tracks.length<=2&&!movie.some(b=>b.type==='mvex'));
  let video=0;
  for(const track of tracks){
    const atoms=boxes(track),tkhd=one(atoms,'tkhd',84);
    const wide=bytes[tkhd.start];
    invalid(wide<=1&&tkhd.end-tkhd.start>=(wide?96:84));
    bytes.fill(0,tkhd.start+4,tkhd.start+(wide?20:12));
    const duration=wide?u64(tkhd.start+28):u32(tkhd.start+20);
    invalid(duration>0&&duration/time.scale<=90);
    const media=boxes(one(atoms,'mdia'));
    const handler=one(media,'hdlr',24);
    const kind=tag(handler.start+8);
    invalid(kind==='vide'||kind==='soun');
    bytes.fill(0,handler.start+24,handler.end);
    const timer=timing(one(media,'mdhd',24));
    const info=boxes(one(media,'minf'));
    const dref=one(boxes(one(info,'dinf')),'dref',8);
    const urls=boxes(dref,8);
    invalid(u32(dref.start+4)===1&&urls.length===1&&u32(one(urls,'url ',4).start)===1);
    const samples=boxes(one(info,'stbl'));
    const description=one(samples,'stsd',8);
    const entries=boxes(description,8);
    invalid(u32(description.start+4)===1&&entries.length===1);
    const entry=entries[0];
    invalid(entry.end-entry.start>=8&&view.getUint16(entry.start+6)===1);
    if(kind==='vide'){
      video++;
      invalid(['avc1','avc3'].includes(entry.type)&&entry.end-entry.start>=78);
      const width=view.getUint16(entry.start+24),height=view.getUint16(entry.start+26);
      invalid(width>0&&height>0&&width<=4096&&height<=4096&&width*height<=4096*2160);
      bytes.fill(0,entry.start+42,entry.start+74);
      const config=one(boxes(entry,78),'avcC',7);
      invalid(bytes[config.start]===1);
    }else{
      invalid(entry.type==='mp4a'&&entry.end-entry.start>=28);
    }
    const sizes=one(samples,'stsz',12),count=u32(sizes.start+8);
    invalid(count>0&&count<=20000&&(u32(sizes.start+4)>0||sizes.start+12+4*count<=sizes.end));
    const stts=one(samples,'stts',8),runs=u32(stts.start+4);
    invalid(runs>0&&runs<=count&&stts.start+8+8*runs<=stts.end);
    let total=0,ticks=0;
    for(let i=0;i<runs;i++){
      const n=u32(stts.start+8+i*8);
      total+=n;ticks+=n*u32(stts.start+12+i*8);
    }
    invalid(total===count&&ticks>0&&ticks/timer.scale<=90+(kind==='soun'?0.5:0));
    const large=samples.some(b=>b.type==='co64'),offset=one(samples,large?'co64':'stco',8);
    const chunks=u32(offset.start+4),step=large?8:4;
    invalid(chunks>=1&&chunks<=count&&offset.start+8+chunks*step<=offset.end);
    for(let i=0;i<chunks;i++){
      const position=(large?u64:u32)(offset.start+8+i*step);
      invalid(position>=data.start&&position<data.end);
    }
  }
  invalid(video===1);
  return {bytes,seconds:time.duration/time.scale};
}

// iOS starts playback by probing bytes 0-1. Never let a partial read bypass
// the identical session and publication checks used for a full request.
export function serveClip(buffer,range){
  const size=buffer.byteLength;
  const headers={
    'Content-Type':'video/mp4','Accept-Ranges':'bytes','Cache-Control':'private, no-store',
    'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy':'same-origin'
  };
  if(!range)return new Response(buffer,{headers:{...headers,'Content-Length':String(size)}});
  const m=/^bytes=(\d{0,16})-(\d{0,16})$/i.exec(range.trim());
  const start=m?.[1]?Number(m[1]):Math.max(0,size-Number(m?.[2]));
  const end=m?.[1]&&m[2]?Math.min(size-1,Number(m[2])):size-1;
  if(!m||start>end||start>=size||(!m[1]&&!m[2]))return new Response(null,{status:416,headers:{
    ...headers,'Content-Range':'bytes */'+size
  }});
  return new Response(buffer.slice(start,end+1),{status:206,headers:{
    ...headers,'Content-Length':String(end-start+1),'Content-Range':`bytes ${start}-${end}/${size}`
  }});
}
