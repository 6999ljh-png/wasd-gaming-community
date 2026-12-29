import {useState} from 'react';
import {CalendarClock,ChevronRight,Check,Clock3,Radio} from 'lucide-react';
import {useTeam} from '../contexts/DuoContext';
import {useHub} from '../contexts/HubContext';
import {gameFor,gameTitle} from '../utils/games';
import {useOrderedGames} from './GameCatalog';
import {Sheet,Spinner} from './Surface';
import {GameIcon} from './ui/portrait';

const dayLabel=(ms:number,locale:string)=>new Date(ms).toLocaleDateString(locale,{
  month:'numeric',day:'numeric',weekday:'short',timeZone:'Asia/Shanghai'
});
const time=(ms:number)=>new Date(ms+28800000).toISOString().slice(11,16);
function useNightLabel(){
  const {evening:{data}}=useTeam();
  const {l}=useHub();
  if(data?.tomorrow)return l('明晚一起玩','Play tomorrow','明晚一起玩');
  return l('今晚一起玩','Play tonight','今晚一起玩');
}

export function NowWaiting({pick}:{pick:(id:string)=>void}){
  const {evening:{data,failed}}=useTeam();
  const {l,language}=useHub();
  if(!data?.waiting.length||failed)return null;
  return <section className="now-waiting">
    <span><Radio size={15}/>{l('有人在等','Searching now','有人在等')}</span>
    <div>{data.waiting.filter(item=>gameFor(item.game)).slice(0,5).map(item=>
      <button key={item.game} type="button" onClick={()=>pick(item.game)}>
        <GameIcon game={gameFor(item.game)!}/>{gameTitle(gameFor(item.game)!,language)} <b>{item.n}{l(' 人',' waiting',' 人')}</b>
      </button>)}</div>
  </section>;
}

export function NightEntry({compact=false}:{compact?:boolean}){
  const [open,show]=useState(false);
  const {evening:{data,load}}=useTeam();
  const {l,language}=useHub();
  const title=useNightLabel();
  const mine=data?.mine;
  const label=mine?gameTitle(gameFor(mine.game)!,language)+' · '+dayLabel(mine.starts,language)+' '+time(mine.starts):
    data?.weekend?l('周末随缘夜','Weekend random duos','週末隨緣夜'):l('随机双排场','Random duos','隨機雙排場');
  const live=mine&&mine.starts<=data.now;
  const event=mine&&data?.weekendSlots?.includes(mine.starts);
  const button=<button type="button" aria-haspopup="dialog" className={compact?'wait-action':'night-invite'} onClick={()=>{void load();show(true);}}>
    <CalendarClock size={compact?16:22}/>
    {compact?title:<>
      <span><strong>{live?l('预约时段已开始','Your slot is live','預約時段已開始'):event?l('周末随缘夜','Weekend random duos','週末隨緣夜'):title}</strong>
        <small>{label}{!mine&&' · 20:00–23:00'}</small></span>
      <b>{mine?l('已约','Booked','已約'):l('预约','Book','預約')}<ChevronRight size={14}/></b>
    </>}
  </button>;
  return <>
    {compact?button:<section className="pane night-card">{button}</section>}
    {open&&<NightSheet close={()=>show(false)}/>}
  </>;
}

function NightSheet({close}:{close:()=>void}){
  const {l,user,language,open,errorText,notify}=useHub();
  const {evening:{data,load,book,failed,busy},selection,duo,active,prepareGame}=useTeam();
  const games=useOrderedGames();
  const title=useNightLabel();
  const [chosen,pick]=useState('');
  const [slot,when]=useState(0);
  const [error,fail]=useState(false);
  const mine=data?.mine;
  const game=chosen||mine?.game||(duo.match.status!=='idle'?duo.match.game:selection.game)||games[0].id;
  const target=slot||mine?.starts;
  const event=!!target&&!!data?.weekendSlots?.includes(target);
  const slots=(event?data?.weekendSlots:data?.slots)||[];
  const start=slots.find(t=>t===target)||slots[0];
  const bookings=data?.bookings.filter(r=>slots.includes(r.starts))||[];
  const same=mine&&game===mine.game&&start===mine.starts;
  const live=mine&&data.now>=mine.starts;
  async function change(cancel=false){
    if(!user){close();open('auth');return;}
    if(!start||busy||failed)return;
    fail(false);
    if(!await book(cancel&&mine?mine:{game,starts:start},cancel)){fail(true);return;}
    close();
    notify(cancel?l('已取消预约','Booking cancelled','已取消預約'):l('预约成功，记得按时回来匹配','Booked. Come back at the scheduled time.','預約成功，記得準時回來配對'));
  }
  return <Sheet title={event?l('周末随缘夜','Weekend random duos','週末隨緣夜'):title} onClose={()=>{if(!busy)close();}} className="night-sheet"
    subtitle={(start?dayLabel(start,language):'')+
      l(' · 北京时间 20:00–23:00',' · 20:00–23:00 UTC+8',' · 北京時間 20:00–23:00')}>
    {failed?<button className="text-link" onClick={load}>{l('加载失败，点此重试','Load failed. Retry','載入失敗，點此重試')}</button>:!data?<Spinner/>:
      <div className="stack">
        {mine&&<div className="night-mine"><Check size={16}/>{l('已约','Booked','已約')} {gameTitle(gameFor(mine.game)!,language)} · {dayLabel(mine.starts,language)} {time(mine.starts)}</div>}
        {!!data.weekendSlots?.length&&<div className="night-days">
          <button type="button" disabled={busy} aria-pressed={!event} onClick={()=>when(data.slots[0])}>{title}</button>
          <button type="button" disabled={busy} aria-pressed={event} onClick={()=>when(data.weekendSlots[0])}>
            {l('周末随缘夜','Weekend duos','週末隨緣夜')}
          </button>
        </div>}
        {(data.weekend||event)&&<p className="night-special">{l('周末随缘夜 · 到点打开「随缘匹配」，多选愿意玩的游戏，优先和在线玩家组队。','Weekend duos · Use Flexible match at your slot to find a teammate across games.','週末隨緣夜 · 到點開啟「隨緣配對」，多選想玩的遊戲，與線上玩家組隊。')}</p>}
        <label>{l('想玩的游戏','Pick a game','想玩的遊戲')}
          <select className="field" disabled={busy} value={game} onChange={e=>pick(e.target.value)}>
            {games.map(g=><option key={g.id} value={g.id}>{gameTitle(g,language)}</option>)}
          </select>
        </label>
        <div className="night-times">{slots.map(t=>{
          const n=bookings.find(s=>s.starts===t&&s.game===game)?.n||0;
          return <button type="button" key={t} onClick={()=>when(t)} disabled={busy} aria-pressed={start===t}>
            <strong><Clock3 size={14}/>{time(t)}</strong>
            <small>{t<=data.now?l('进行中','Live','進行中'):user?n+l(' 人预约',' booked',' 人預約'):l('可预约','Available','可預約')}</small>
          </button>;
        })}</div>
        <p>{l('每场 1 小时。预约只登记意向，人数包含自己。到点打开网站会看到提示，需手动开始匹配。改约将替换当前预约。','One hour per slot. Counts include you. Open WASD during your slot for a reminder and start matching yourself. Changes replace your booking.','每場 1 小時。預約只登記意願，人數包含自己。到點開啟網站會看到提示，需手動開始配對。改約會替換目前預約。')}</p>
        {!!bookings.length&&<div className="night-others">{bookings.slice(0,6).map(row=>
          <button type="button" disabled={busy} key={row.game+row.starts} onClick={()=>{pick(row.game);when(row.starts);}}>
            {time(row.starts)} · {gameTitle(gameFor(row.game)!,language)} · {row.n}{l(' 人',' booked',' 人')}
          </button>)}</div>}
        {error&&<p role="alert">{errorText}</p>}
        {same&&live&&!active&&<button type="button" className="btn solid" onClick={()=>{close();prepareGame(game);}}>
          {l('选好游戏，去匹配','Select game and go to matching','選好遊戲，去配對')}</button>}
        {!same&&<button type="button" disabled={busy} className="btn solid" onClick={()=>change()}>
          {busy?<Spinner/>:!user?l('登录后预约','Sign in to book','登入後預約'):mine?l('确认改约','Change booking','確認改約'):l('确认预约','Book slot','確認預約')}
        </button>}
        {mine&&<button type="button" disabled={busy} className="btn soft" onClick={()=>change(true)}>
          {l('取消预约','Cancel booking','取消預約')}</button>}
      </div>}
  </Sheet>;
}
