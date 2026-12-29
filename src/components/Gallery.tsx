import {useRef,useEffect} from 'react';
import {ChevronLeft,ChevronRight} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {Sheet} from './Surface';

export function Gallery({images,title,index,change}:{images:string[];title:string;index:number;change:(i?:number)=>void}){
  const {l}=useHub();
  const start=useRef<{x:number;y:number}>();
  const last=images.length-1;
  const move=(by:number)=>change(Math.min(last,Math.max(0,index+by)));
  useEffect(()=>{
    function key(e:KeyboardEvent){
      if(e.metaKey||e.ctrlKey||e.altKey||e.shiftKey)return;
      if(e.key==='ArrowLeft')change(Math.max(0,index-1));
      if(e.key==='ArrowRight')change(Math.min(last,index+1));
    }
    window.addEventListener('keydown',key);
    return ()=>window.removeEventListener('keydown',key);
  },[change,index,last]);
  return <Sheet title={title} onClose={()=>change()} className="image-view post-lightbox">
    <img src={images[index]} alt={title+' '+(index+1)} draggable={false}
      onTouchStart={e=>{
        const p=e.touches[0];
        start.current=e.touches.length===1?{x:p.clientX,y:p.clientY}:undefined;
      }} onTouchCancel={()=>{start.current=undefined;}}
      onTouchEnd={e=>{
        const prev=start.current;
        start.current=undefined;
        if(!prev||e.touches.length||!e.changedTouches.length)return;
        const dx=e.changedTouches[0].clientX-prev.x,dy=e.changedTouches[0].clientY-prev.y;
        if(Math.abs(dx)>=44&&Math.abs(dx)>1.5*Math.abs(dy))move(dx<0?1:-1);
      }}/>
    {last>0&&<div className="photo-nav">
      <button className="btn soft" aria-label={l('上一张','Previous photo','上一張')} disabled={index===0}
        onClick={()=>move(-1)}><ChevronLeft size={20}/></button>
      <span aria-live="polite">{index+1} / {images.length}</span>
      <button className="btn soft" aria-label={l('下一张','Next photo','下一張')} disabled={index===last}
        onClick={()=>move(1)}><ChevronRight size={20}/></button>
    </div>}
  </Sheet>;
}
