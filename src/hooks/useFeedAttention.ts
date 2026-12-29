import {useEffect,type RefObject} from 'react';
import {useHub} from '../contexts/HubContext';
import {gameFor} from '../utils/games';

export function useGameSignal(game:string|undefined,kind:'read'|'hub'|'search',insideSearch=false){
  const {interests:{note,enabled},modal}=useHub();
  const id=gameFor(game)?.id;
  useEffect(()=>{
    if(!enabled||!id||modal&&!(insideSearch&&modal==='search'))return;
    let timeout=0;
    function arm(){
      clearTimeout(timeout);
      if(!document.hidden)timeout=window.setTimeout(()=>{
        if(insideSearch||!document.querySelector('[role=dialog]'))note(id,kind);
      },kind==='search'?1450:kind==='hub'?2400:8000);
    }
    arm();
    document.addEventListener('visibilitychange',arm);
    return ()=>{clearTimeout(timeout);document.removeEventListener('visibilitychange',arm);};
  },[id,note,enabled,modal,kind,insideSearch]);
}

// Treat only the post near the center of a stationary visible viewport as
// a read. Rapid scrolling, background tabs, editors and sheets never count.
export function useFeedAttention(container:RefObject<HTMLDivElement>,watch:boolean,context:string){
  const {interests:{note,enabled},modal}=useHub();
  useEffect(()=>{
    const root=container.current;
    if(!enabled||!watch||!root||modal)return;
    let timer=0;
    const centered=()=>{
      if(document.hidden||document.querySelector('[role=dialog]'))return;
      const element=document.elementFromPoint(root.getBoundingClientRect().left+root.clientWidth/2,window.innerHeight*.48);
      const row=element?.closest<HTMLElement>('[data-read-game]');
      return row&&root.contains(row)?row:undefined;
    };
    function reset(){
      window.clearTimeout(timer);
      if(document.hidden)return;
      timer=window.setTimeout(()=>{
        const target=centered();
        if(target)timer=window.setTimeout(()=>{
          if(centered()===target)note(target.dataset.readGame,'read');
        },8000);
      },180);
    }
    reset();
    document.addEventListener('visibilitychange',reset);
    window.addEventListener('scroll',reset,{passive:true});
    return ()=>{
      window.clearTimeout(timer);
      window.removeEventListener('scroll',reset);
      document.removeEventListener('visibilitychange',reset);
    };
  },[container,context,enabled,watch,modal,note]);
}
