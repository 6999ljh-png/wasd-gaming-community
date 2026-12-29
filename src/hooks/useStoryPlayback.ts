import {useEffect,useLayoutEffect,useRef,useState,type PointerEvent} from 'react';

// Pointer capture keeps a long press a pause even if a finger drifts.
// Horizontal swipes move between people. Short taps step through a post.
export function useStoryGesture(step:(delta:number)=>void,person:(delta:number)=>void,close:()=>void){
  const [held,hold]=useState(false);
  const down=useRef<{x:number;y:number;at:number;id:number}>();
  function cancel(){down.current=undefined;hold(false);}
  return {held,gestures:{
    onPointerDown:(e:PointerEvent<HTMLDivElement>)=>{
      if(!e.isPrimary||e.button!==0){cancel();return;}
      e.currentTarget.setPointerCapture(e.pointerId);
      down.current={x:e.clientX,y:e.clientY,at:performance.now(),id:e.pointerId};
      hold(true);
    },
    onPointerCancel:cancel,onLostPointerCapture:cancel,
    onContextMenu:(e:{preventDefault:()=>void})=>e.preventDefault(),
    onPointerUp:(e:PointerEvent<HTMLDivElement>)=>{
      const start=down.current;
      cancel();
      if(!start||start.id!==e.pointerId)return;
      const dx=e.clientX-start.x,dy=e.clientY-start.y;
      if(Math.abs(dx)>48&&Math.abs(dx)>Math.abs(dy)*1.35){person(dx<0?1:-1);return;}
      if(dy>68&&dy>Math.abs(dx)*1.4){close();return;}
      if(Math.hypot(dx,dy)>16||performance.now()-start.at>300)return;
      const box=e.currentTarget.getBoundingClientRect();
      step(start.x<box.left+box.width*.4?-1:1);
    }
  }};
}

// iOS Safari may move the visual viewport instead of resizing a fixed
// dialog when a reply brings up the keyboard. Leave pinch zoom native.
export function useStoryViewport(){
  const [bounds,set]=useState<{height:number;top:number}>();
  useLayoutEffect(()=>{
    const screen=window.visualViewport;
    if(!screen)return;
    function fit(){
      if(!screen||screen.scale!==1){set(undefined);return;}
      const height=Math.round(screen.height),top=Math.round(screen.offsetTop);
      set(prev=>prev?.height===height&&prev.top===top?prev:{height,top});
    }
    fit();
    screen.addEventListener('resize',fit);
    screen.addEventListener('scroll',fit);
    return ()=>{
      screen.removeEventListener('resize',fit);
      screen.removeEventListener('scroll',fit);
    };
  },[]);
  return bounds;
}

export function useStoryVisibility(){
  const [visible,set]=useState(!document.hidden);
  useEffect(()=>{
    const changed=()=>set(!document.hidden);
    document.addEventListener('visibilitychange',changed);
    return ()=>document.removeEventListener('visibilitychange',changed);
  },[]);
  return visible;
}

// Drive the bar without rerendering a whole picture or video on every frame.
// A frozen frame consumes no time while typing, holding or in a background tab.
export function useStoryProgress(frame:number,count:number,playing:boolean,ms:number,step:()=>void){
  const bar=useRef<HTMLSpanElement>(null),elapsed=useRef(0),next=useRef(step);
  next.current=step;
  const draw=(fraction:number)=>{
    if(bar.current)bar.current.style.transform='scaleX('+Math.min(1,(frame+fraction)/count)+')';
  };
  useLayoutEffect(()=>{elapsed.current=0;draw(0);},[frame,count]);
  useEffect(()=>{
    if(!playing||!ms)return;
    let last=performance.now(),request=0;
    function tick(now:number){
      if(!document.hidden)elapsed.current+=Math.min(200,Math.max(0,now-last));
      last=now;
      draw(elapsed.current/ms);
      if(elapsed.current>=ms)next.current();
      else request=requestAnimationFrame(tick);
    }
    request=requestAnimationFrame(tick);
    return ()=>cancelAnimationFrame(request);
  },[playing,frame,count,ms]);
  return {bar,draw};
}
