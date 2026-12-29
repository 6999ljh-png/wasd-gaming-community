import { useEffect,useLayoutEffect,useRef } from 'react';
import { Check, ChevronRight, Gamepad2 } from 'lucide-react';
import { useHub } from '../contexts/HubContext';
import { gameTitle } from '../utils/games';
import { GameIcon } from './ui/portrait';
import { useOrderedGames } from './GameCatalog';

type Picker={selected:string;extra?:string[];pick:(id:string)=>void;showAll:()=>void};

export function GameStrip({picker}:{picker?:Picker}) {
  const games=useOrderedGames();
  const { go,language,l } = useHub();
  const sectionRef=useRef<HTMLElement>(null);
  const stripRef=useRef<HTMLDivElement>(null);

  useEffect(()=>{
    const section=sectionRef.current, strip=stripRef.current;
    if (!section || !strip) return;
    const scrollGames=(event:WheelEvent)=>{
      if (!event.cancelable || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const {deltaMode,deltaY,deltaX}=event;
      if (Math.abs(deltaY)<=Math.abs(deltaX)) return;
      const end=strip.scrollWidth-strip.clientWidth;
      // Layout rounds scrollWidth to whole pixels, but scrollLeft may be fractional.
      const remaining=deltaY>0 ? end-strip.scrollLeft : strip.scrollLeft;
      if (end<=1 || remaining<=1) return;

      const unit=deltaMode===WheelEvent.DOM_DELTA_PAGE ? strip.clientWidth :
        deltaMode===WheelEvent.DOM_DELTA_LINE ? 32 : 1;
      event.preventDefault();
      strip.scrollLeft+=deltaY*unit;
    };
    // React delegates wheel events passively. Only this section needs to cancel page scrolling.
    section.addEventListener('wheel',scrollGames,{passive:false});
    return ()=>section.removeEventListener('wheel',scrollGames);
  },[]);

  // Keep a saved choice visible after resizing or loading a player's library.
  // Changing focus or selecting a tile must not scroll the surrounding page.
  const order=games.map(g=>g.id).join('/');
  useLayoutEffect(()=>{
    const strip=stripRef.current;
    if(!strip||!picker?.selected)return;
    const align=()=>{
      const selected=strip.querySelector('[aria-pressed=true]');
      if(!selected)return;
      const tile=selected.getBoundingClientRect(), bounds=strip.getBoundingClientRect();
      if(tile.left<bounds.left-1||tile.right>bounds.right+1){
        strip.scrollLeft+=tile.left-bounds.left-(strip.clientWidth-tile.width)/2;
      }
    };
    align();
    const observer=new ResizeObserver(align);
    observer.observe(strip);
    return ()=>observer.disconnect();
  },[picker?.selected,order]);

  const label=picker?l('选择游戏','Choose game','選擇遊戲'):l('游戏分区','Game hubs','遊戲分區');
  const selectedGame=picker&&games.find(g=>g.id===picker.selected);
  return <section className="game-section" ref={sectionRef}>
    <div className="section-line">
      <h2>{!picker&&<Gamepad2/>}<span>{label}</span>
        {selectedGame&&<small title={gameTitle(selectedGame,language)}>{gameTitle(selectedGame,language)}</small>}
      </h2>
      <button className="more" onClick={picker?picker.showAll:()=>go('games')}>{l('全部游戏','All games','所有遊戲')} · {games.length}<ChevronRight/></button>
    </div>
    <div className="game-strip" ref={stripRef} role="group" aria-label={label}>{games.map(game =>
      <button className="hub-tile" key={game.id} aria-pressed={picker?picker.selected===game.id||!!picker.extra?.includes(game.id):undefined}
        title={gameTitle(game,language)} onClick={()=>picker?picker.pick(game.id):go('game',game.id)}>
        <span><GameIcon game={game}/>{(picker?.selected===game.id||picker?.extra?.includes(game.id))&&<i><Check size={13} strokeWidth={3.5}/></i>}</span>
        <strong>{gameTitle(game,language)}</strong>
      </button>)}
    </div>
  </section>;
}
