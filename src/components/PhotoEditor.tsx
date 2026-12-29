import {useEffect,useRef,useState,type PointerEvent} from 'react';
import {ArrowLeft,ArrowRight,Check,Crop,Grip,ImagePlus,Star,Trash2,X} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {CommunityError} from '../utils/communityApi';
import {Sheet,Spinner} from './Surface';

const MiB=1024*1024;
const accepted=['image/jpeg','image/png','image/webp','image/gif'];
type Area={x:number;y:number;width:number;height:number};
const encode=(blob:Blob)=>new Promise<string>((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>resolve(String(reader.result));reader.onerror=reader.onabort=()=>reject(Error('read'));
  reader.readAsDataURL(blob);
});
function scaled(image:HTMLImageElement,area:Area,alpha:boolean):Promise<Blob>{
  const canvas=document.createElement('canvas'),scale=Math.min(1,2048/Math.max(area.width,area.height));
  canvas.width=Math.max(1,Math.round(area.width*scale));canvas.height=Math.max(1,Math.round(area.height*scale));
  const ctx=canvas.getContext('2d');
  if(!ctx)throw Error('canvas');
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(image,area.x,area.y,area.width,area.height,0,0,canvas.width,canvas.height);
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>{
    canvas.width=canvas.height=1;
    if(blob&&blob.size<=5*MiB)resolve(blob);else reject(Error('size'));
  },alpha?'image/webp':'image/jpeg',.86));
}
async function prepare(file:File){
  if(file.type==='image/gif'||file.size<450*1024)return file;
  const src=URL.createObjectURL(file);
  try{
    const img=new Image();img.src=src;await img.decode();
    const width=img.naturalWidth,height=img.naturalHeight;
    if(width*height>50000000)throw Error('size');
    const result=await scaled(img,{x:0,y:0,width,height},file.type!=='image/jpeg');
    return result.size<file.size||Math.max(width,height)>2048?result:file;
  }finally{URL.revokeObjectURL(src);}
}

function CropImage({src,apply,close}:{src:string;apply:(file:Blob)=>Promise<void>;close:()=>void}){
  const {l}=useHub();
  const [image,set]=useState<HTMLImageElement>(),[ratio,aspect]=useState(1),[zoom,scale]=useState(1);
  const [x,horizontal]=useState(50),[y,vertical]=useState(50),[busy,wait]=useState(false),[error,warn]=useState(false);
  const canvas=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    let live=true;
    const img=new Image();img.src=src;
    void img.decode().then(()=>{if(live)set(img);}).catch(()=>{if(live)warn(true);});
    return ()=>{live=false;};
  },[src]);
  const w=image?.naturalWidth||1,h=image?.naturalHeight||1;
  const width=Math.min(w,h*ratio)/zoom,height=width/ratio;
  const area={x:(w-width)*x/100,y:(h-height)*y/100,width,height};
  useEffect(()=>{
    const el=canvas.current;
    if(!el||!image)return;
    const ctx=el.getContext('2d');
    ctx?.clearRect(0,0,el.width,el.height);
    ctx?.drawImage(image,area.x,area.y,width,height,0,0,el.width,el.height);
  },[image,area.x,area.y,width,height]);
  async function save(){
    if(!image||busy)return;
    wait(true);warn(false);
    try{await apply(await scaled(image,area,!src.endsWith('.jpg')));close();}
    catch{warn(true);}finally{wait(false);}
  }
  return <Sheet title={l('裁剪图片','Crop photo','裁切圖片')} onClose={()=>{if(!busy)close();}}>
    <div className="crop-sheet stack">
      <canvas ref={canvas} width={650} height={Math.round(650/ratio)}/>
      <div className="ratio-row">{[1,4/3,16/9].map((v,i)=><button type="button" className="btn soft" key={v} aria-pressed={v===ratio}
        onClick={()=>aspect(v)}>{['1∶1','4∶3','16∶9'][i]}</button>)}</div>
      <label>{l('缩放','Zoom','縮放')}<input type="range" min="1" max="3" step=".02" value={zoom} onChange={e=>scale(+e.target.value)}/></label>
      <label>{l('水平位置','Horizontal','水平位置')}<input type="range" disabled={width>=w} value={x} onChange={e=>horizontal(+e.target.value)}/></label>
      <label>{l('垂直位置','Vertical','垂直位置')}<input type="range" disabled={height>=h} value={y} onChange={e=>vertical(+e.target.value)}/></label>
      {error&&<p role="alert" className="form-error">{l('图片不可用，请重新添加。','Photo unavailable. Add it again.','圖片無法使用，請重新加入。')}</p>}
      <button type="button" className="btn solid" disabled={!image||busy} onClick={()=>void save()}>{busy?<Spinner/>:<Check size={15}/>}
        {l('应用裁剪','Apply crop','套用裁切')}</button>
    </div>
  </Sheet>;
}

export async function commentImage(file:File){
  if(!accepted.includes(file.type)||!file.size||file.size>(file.type==='image/gif'?5:16)*MiB)throw Error('size');
  const prepared=await prepare(file);
  if(prepared.size>5*MiB)throw Error('size');
  return encode(prepared);
}
type Props={images:string[];change:(images:string[],edit?:{from:string;to?:string})=>void;working:(busy:boolean)=>void;disabled:boolean};
export function PhotoEditor({images,change,working,disabled}:Props){
  const {l,api}=useHub();
  const [selected,pick]=useState(0),[drag,setDrag]=useState<number>(),[target,mark]=useState<number>();
  const [cropping,crop]=useState(false),[error,warn]=useState(''),[progress,report]=useState('');
  const [broken,flag]=useState<string[]>([]);
  const index=Math.min(selected,images.length-1),src=images[index];
  const caption=l('添加图片','Add photos','加入圖片');
  const hint=l('最多 9 张，单张最多 16 MB，动图最多 5 MB。','Up to 9 photos, 16 MB each or 5 MB for GIFs.','最多 9 張，每張最多 16 MB，動圖最多 5 MB。');
  const send=async(file:Blob)=>{
    if(file.size>5*MiB)throw Error('size');
    return (await api<{url:string}>('/upload/post-image',{image:await encode(file)})).url;
  };
  async function add(files:File[]){
    if(disabled||!files.length)return;
    if(files.length+images.length>9||files.some(f=>!accepted.includes(f.type)||!f.size||f.size>(f.type==='image/gif'?5:16)*MiB)){
      warn(hint+' JPG / PNG / WebP / GIF');return;
    }
    const next=[...images];let failures=0,limited=false;
    working(true);warn('');
    try{
      for(const [i,file] of files.entries()){
        report(l('正在上传','Uploading','正在上傳')+' '+(i+1)+' / '+files.length);
        try{next.push(await send(await prepare(file)));change([...next]);}
        catch(e){
          failures++;
          if(e instanceof CommunityError&&[401,423,429].includes(e.status)){limited=true;break;}
        }
      }
      if(failures)warn(limited?l('上传已暂停。已传图片已保留，请稍后重试。','Uploads paused. Completed files are kept.','上傳已暫停。已上傳圖片已保留，請稍後重試。'):
        failures+l(' 张图片未上传。请检查格式或压缩后重试。',' photo(s) failed. Check format or compress and retry.',' 張圖片未上傳，請檢查格式或壓縮後重試。'));
    }finally{report('');working(false);}
  }
  function move(from:number,to:number){
    if(disabled||from===to||from<0||to<0||to>=images.length)return;
    const next=[...images];next.splice(to,0,...next.splice(from,1));change(next);pick(to);
  }
  function remove(n:number){
    change(images.filter((_,i)=>i!==n),{from:images[n]});
    pick(n<=index?Math.max(0,index-1):index);warn('');
  }
  function photoAt(e:PointerEvent<HTMLButtonElement>){
    const tile=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('[data-photo]');
    if(tile&&tile.parentElement===e.currentTarget.closest('.photo-grid'))return Number(tile.dataset.photo);
  }
  function finish(){setDrag(undefined);mark(undefined);}
  const replace=async (file:Blob)=>{
    working(true);
    try{const next=[...images];next[index]=await send(file);change(next,{from:src,to:next[index]});}finally{working(false);}
  };
  return <div className="photo-editor">
    <div className="photo-top">
      <label className="file-picker btn soft" aria-disabled={disabled||images.length>=9}>
        <ImagePlus size={17}/>{caption}
        <input multiple type="file" accept={accepted.join(',')} disabled={disabled||images.length>=9}
          onChange={e=>{void add(Array.from(e.target.files||[]));e.target.value='';}}/>
      </label>
      <small aria-live="polite">{progress||images.length+' / 9'}</small>
    </div>
    {!!images.length&&<>
      <div className="photo-grid">
        {images.map((url,i)=><div className={'photo-tile'+(target===i?' target':'')} key={url+i} data-photo={i}
          onDragOver={e=>{e.preventDefault();if(drag!==undefined)mark(i);}} onDrop={e=>{e.preventDefault();if(drag!==undefined)move(drag,i);finish();}}>
          <button type="button" className="photo-select" aria-pressed={i===index} disabled={disabled} draggable
            onDragStart={e=>{e.dataTransfer.setData('text/plain',String(i));setDrag(i);}} onDragEnd={finish} onClick={()=>pick(i)}
            aria-label={l('编辑图片 ','Edit photo ','編輯圖片 ')+(i+1)}>
            <img src={url} alt="" draggable={false} onError={()=>flag(all=>all.includes(url)?all:[...all,url])}/>
            {!i&&<span>{l('封面','Cover','封面')}</span>}
          </button>
          <button type="button" className="photo-x" disabled={disabled} onClick={()=>remove(i)}
            aria-label={l('移除图片','Remove image','移除圖片')+(i+1)}><X size={14}/></button>
          <button type="button" className="photo-grip" disabled={disabled} aria-label={l('拖动排序 ','Drag to move ','拖曳排序 ')+(i+1)}
            onPointerDown={e=>{
              if(!e.isPrimary||e.button!==0)return;
              setDrag(i);pick(i);e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))mark(photoAt(e));}}
            onPointerUp={e=>{
              if(!e.currentTarget.hasPointerCapture(e.pointerId))return;
              const to=photoAt(e);
              if(to!==undefined)move(i,to);
              finish();
            }} onPointerCancel={finish}>
            <Grip size={16}/></button>
        </div>)}
      </div>
      <div className="photo-actions">
        <button type="button" disabled={disabled||!index} onClick={()=>move(index,index-1)} aria-label={l('前移','Move earlier','前移')}><ArrowLeft size={16}/></button>
        <button type="button" disabled={disabled||index===images.length-1} onClick={()=>move(index,index+1)} aria-label={l('后移','Move later','後移')}><ArrowRight size={16}/></button>
        <button type="button" disabled={disabled||!index} onClick={()=>move(index,0)}><Star size={15}/>{l('设封面','Set cover','設封面')}</button>
        <button type="button" disabled={disabled||src?.endsWith('.gif')} onClick={()=>crop(true)}><Crop size={15}/>{l('裁剪','Crop','裁切')}</button>
        <button type="button" disabled={disabled} onClick={()=>remove(index)} aria-label={l('删除所选图片','Remove selected photo','移除所選圖片')}><Trash2 size={15}/></button>
      </div>
    </>}
    {images.some(url=>broken.includes(url))&&<small role="alert" className="form-error">{l('有图片加载失败，请检查网络或重新添加。','Some photos failed to load. Check your connection or add again.','有圖片載入失敗，請檢查網路或重新加入。')}</small>}
    {error&&<p role="alert" className="form-error">{error}</p>}
    {cropping&&src&&<CropImage src={src} apply={replace} close={()=>crop(false)}/>}
  </div>;
}
