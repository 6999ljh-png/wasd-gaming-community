import {useEffect,useState} from 'react';
import {CalendarDays,ChevronRight,RefreshCw} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import type {RallyCard} from '../utils/rally';
import {PlanSummary} from './RallyPlan';
import {Blank,Sheet,Spinner} from './Surface';

type Booking={post:string;title:string;host:boolean;inside:boolean;approved:number|null;pending:number;card:RallyCard};
type Page={items:Booking[];next:number|null};

function Schedule({close}:{close:()=>void}){
  const {api,go,l,errorText}=useHub();
  const [page,set]=useState<Page>(),[offset,move]=useState(0),[load,reload]=useState(0);
  const [busy,wait]=useState(true),[failed,fail]=useState(false);
  useEffect(()=>{
    let current=true;
    wait(true);fail(false);
    void api<Page>('/rallies/mine?offset='+offset).then(data=>{
      if(current)set(data);
    }).catch(()=>{if(current)fail(true);}).finally(()=>{if(current)wait(false);});
    return ()=>{current=false;};
  },[api,load,offset]);
  return <Sheet title={l('我的约玩','My plans','我的約玩')} className="my-rallies" onClose={close}>
    <div className="stack">
      <div className="schedule-info">
        <span>{l('按本地开玩时间排列，只显示未结束的招募。','Active recruitment only, in your local time.','依本地開玩時間排列，只顯示未結束的招募。')}</span>
        <button className="tool" aria-label={l('刷新','Refresh','重新整理')} disabled={busy} onClick={()=>reload(n=>n+1)}><RefreshCw size={16}/></button>
      </div>
      {busy?<Spinner/>:failed?<p role="alert">{errorText}</p>:page?.items.length?page.items.map(item=>{
        const label=item.host?item.pending?item.pending+l(' 人待审批',' pending',' 人待審批'):l('我发起的','Hosting','我發起的'):
          item.inside?l('已在队内','In squad','已在隊內'):item.approved?
            item.card.launched?l('可以进队','Ready to join','可以進隊'):l('已留位','Reserved','已留位'):
            l('等待审批','Pending','等待審批');
        return <button className="schedule-entry" key={item.post} onClick={()=>{close();go('post',item.post);}}>
          <span><strong>{item.title}</strong><b>{label}<ChevronRight size={15}/></b></span>
          <PlanSummary card={item.card}/>
        </button>;
      }):<Blank>{l('还没有约玩。去「找搭子」发起或加入一场。','Find a team or host a game in Team up.','還沒有約玩，前往「找隊友」發起或加入一場。')}</Blank>}
      <div className="form-actions">
        {offset>0&&<button className="btn soft" disabled={busy} onClick={()=>move(offset-20)}>{l('上一页','Previous','上一頁')}</button>}
        {!failed&&page?.next!=null&&<button className="btn soft" disabled={busy} onClick={()=>move(page.next!)}>{l('下一页','Next','下一頁')}</button>}
      </div>
    </div>
  </Sheet>;
}
export function MyRallies(){
  const {l,user}=useHub();
  const [open,show]=useState(false);
  if(!user)return null;
  return <>
    <button className="btn soft" onClick={()=>show(true)}><CalendarDays size={16}/>{l('我的约玩','My plans','我的約玩')}</button>
    {open&&<Schedule key={user.id} close={()=>show(false)}/>}
  </>;
}
