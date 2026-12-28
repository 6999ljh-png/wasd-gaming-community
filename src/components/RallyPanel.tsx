import {useEffect,useRef,useState} from 'react';
import {ArrowRight,Check,RefreshCw,X} from 'lucide-react';
import {useCommunity} from '../contexts/CommunityContext';
import {useHub,type Post} from '../contexts/HubContext';
import {useTeam} from '../contexts/DuoContext';
import {CommunityError} from '../utils/communityApi';
import {type DetailCard,type RallyMember} from '../utils/rally';
import {PlanSummary} from './RallyPlan';
import {Sheet,Spinner} from './Surface';
import {Portrait} from './ui/portrait';

type Detail={card:DetailCard;roster:RallyMember[];now:number};
type Action='launch'|'join'|'close'|'renew'|'reserve'|'withdraw'|'approve'|'decline';
type Intent={action:Action;request?:string;name?:string;offer:string;word:string};
export function RallyPanel({post}:{post:Post}){
  const {api,go,l,user,open,notify,errorText,refresh}=useHub();
  const {refreshParty,squad}=useCommunity();
  const {active,outgoing}=useTeam();
  const [detail,set]=useState<Detail>(),[failed,fail]=useState(false),[revision,bump]=useState(0);
  const [intent,choose]=useState<Intent>(),[mic,talk]=useState(false),[error,warn]=useState(''),[busy,wait]=useState(false);
  const path='/posts/'+encodeURIComponent(post.id)+'/rally';
  const version=useRef(0);
  const retry=()=>bump(v=>v+1);
  useEffect(()=>{
    if(!user)return;
    let live=true,pending=false;
    const load=async()=>{
      if(pending||document.hidden||!live)return;
      const generation=++version.current;
      pending=true;
      try{
        const result=await api<Detail>(path);
        if(live&&version.current===generation){set(result);fail(false);}
      }catch{if(live&&version.current===generation)fail(true);}
      finally{pending=false;}
    };
    void load();
    const timer=window.setInterval(load,12000);
    document.addEventListener('visibilitychange',load);
    window.addEventListener('online',load);
    return ()=>{live=false;clearInterval(timer);document.removeEventListener('visibilitychange',load);window.removeEventListener('online',load);};
  },[api,path,revision,user?.id,squad?.id]);
  if(!user)return <button className="btn soft" onClick={()=>open('auth')}>{l('登录查看招募','Sign in to view recruitment','登入查看招募')}</button>;
  const card=detail?.card;
  const stale=l('招募已变更或席位已被占用，请刷新。','The team changed or filled up. Refresh to check.','招募已變更或席位已被佔用，請重新整理。');
  const reload=<button className="text-link" disabled={busy} onClick={retry}><RefreshCw size={14}/>{l('刷新招募','Refresh','重新整理招募')}</button>;
  if(!card||!detail)return failed?reload:<Spinner/>;
  const now=detail.now,earliest=card.starts-1800000;
  const occupied=!!squad||!!active||!!outgoing;
  const reserved=card.approved===1,queued=card.approved===0;
  const full=card.members>=card.capacity;
  const enter=card.launched&&(!card.approval||reserved);
  function button(action:Action,word:string,solid=false,row?:RallyMember){
    return <button className={'btn '+(solid?'solid':'soft')} disabled={busy||failed}
      onClick={()=>{warn('');talk(false);choose({action,word,offer:card!.offer,request:row?.request,name:row?.name});}}>{word}{solid&&<ArrowRight size={15}/>}</button>;
  }
  const onTeam=intent?.action==='join'||intent?.action==='launch';
  const voice=onTeam||intent?.action==='reserve';
  const outdated=intent&&(intent.offer!==card.offer||failed||onTeam&&occupied||
    (!card.active&&intent.action!=='renew'&&intent.action!=='withdraw'));
  async function confirm(){
    if(!intent||busy||outdated)return;
    const {action,offer,request}=intent;
    wait(true);warn('');version.current++;
    try{
      if(action==='join'||action==='launch'){
        await api('/squads/enter',{action,rally:offer,mic});
        refreshParty();choose(undefined);go('squads');
      }else{
        await api(path,{offer,request,action,mic});
        choose(undefined);retry();refreshParty();
        notify(action==='reserve'?(card?.approval?l('已申请，等待队长处理','Request sent','已申請，等待隊長處理'):l('已留位，开队时会通知你','Seat reserved','已留位，開隊時會通知你')):
          l('招募已更新','Recruitment updated','招募已更新'));
      }
      void refresh();
    }catch(e){
      const status=e instanceof CommunityError?e.status:0;
      warn(status===409?stale:status===423?l('账号暂时受限','Account restricted','帳號暫時受限'):
        status===429?l('操作频繁，请稍后再试','Try again later','操作頻繁，請稍後再試'):errorText);
      retry();refreshParty();
    }finally{wait(false);}
  }
  const busyText=l('请先结束当前组队或邀请。','Finish your current team or invitation first.','請先結束目前組隊或邀請。');
  return <section className="rally-panel">
    <PlanSummary card={card}/>
    <div className="rally-tools">
      {card.inside&&<button className="btn solid" onClick={()=>go('squads')}>{l('返回小队','My squad','返回小隊')}</button>}
      {card.host?<>{card.active?<>{!card.launched&&(
        now<earliest?<small>{l('开玩前 30 分钟可以建队。','You can open the room 30 min before play.','開玩前 30 分鐘可以建隊。')}</small>:
        occupied?<small>{busyText}</small>:button('launch',l('立即开队','Open room','立即開隊'),true))}
        {button('close',l('结束招募','Close recruitment','結束招募'))}</>:
        button('renew',l('再次招募','Recruit again','再次招募'),true)}</>:
        !card.inside&&card.active&&<>
          {!card.eligible?<small>{l('暂时无法加入这支队伍。','This team is unavailable.','暫時無法加入這支隊伍。')}</small>:
           queued?<small>{l('等待队长审批','Awaiting approval','等待隊長審批')}</small>:
           reserved&&!card.launched?<small>{l('已留位，队长开队后会通知你。','Reserved. You will be notified when the room opens.','已留位，隊長開隊後會通知你。')}</small>:
           (!full||reserved)&&(enter?occupied?<small>{busyText}</small>:button('join',l('加入小队','Join squad','加入小隊'),true):
            button('reserve',card.approval?l('申请加入','Request to join','申請加入'):l('预约留位','Reserve a seat','預約留位'),true))}
          {(queued||reserved)&&button('withdraw',queued?l('撤回申请','Withdraw','撤回申請'):l('取消留位','Release seat','取消留位'))}
        </>}
      {reload}
    </div>
    {failed&&<p role="alert" className="form-error">{errorText}</p>}
    {card.host&&detail.roster.map(row=><div key={row.request} className="rally-row">
      <button className="author-link" onClick={()=>go('player',row.id)}><Portrait name={row.name} avatar={row.avatar} size={30}/><strong>{row.name}</strong></button>
      {row.approved?<small>{l('已留位','Reserved','已留位')}</small>:!full&&button('approve',l('同意','Approve','同意'),true,row)}
      {button('decline',row.approved?l('释放席位','Release','釋放席位'):l('拒绝','Decline','拒絕'),false,row)}
    </div>)}
    {intent&&<Sheet title={intent.word} className="sq-sheet" onClose={()=>{if(!busy)choose(undefined);}}>
      <div className="stack sq-form">
        <PlanSummary card={card}/>
        {voice&&<label className="sq-check"><input type="checkbox" checked={mic} onChange={e=>talk(e.target.checked)} disabled={busy}/>
          {l('我可以在游戏里开麦','I can use in-game voice','我可以在遊戲裡開麥')}</label>}
        <p>{onTeam?l('队友将看到你的昵称和头像。仅在满员且全员准备后共享选填的游戏 ID。','Teammates will see your name and avatar. Optional IDs show only after everyone is ready.','隊友將看到你的暱稱和頭像。滿員且全員準備後才共享選填的遊戲 ID。'):
          intent.action==='reserve'?l('队长会看到你的昵称和头像。开队后仍需你确认进队。','The captain sees your profile. Join separately after the room opens.','隊長會看到暱稱和頭像。開隊後仍需確認入隊。'):
          intent.action==='close'?l('结束招募会清除申请和留位。帖子保留，已经进入的小队继续保持私密。','End applications and reservations. Keep the post and any existing private room.','結束招募會清除申請及留位，保留貼文和現有私密小隊。'):
          intent.action==='renew'?l('按原有条件从现在开始招募 2 小时。原来的申请和留位不再有效。','Recruit for 2 hours with the same settings and an empty list.','依原有條件從現在起招募 2 小時，不保留舊申請及留位。'):
          [intent.word,intent.name].filter(Boolean).join(' · ')}</p>
        {(error||outdated)&&<p role="alert" className="form-error">{outdated?stale:error}</p>}
        <button className="btn solid" onClick={()=>void confirm()} disabled={busy||outdated||!!(voice&&card.requireMic&&!mic)}>
          {busy?<Spinner/>:<Check size={16}/>}{l('确认','Confirm','確認')}</button>
        <button className="text-link" disabled={busy} onClick={()=>choose(undefined)}><X size={14}/>{l('取消','Cancel','取消')}</button>
      </div>
    </Sheet>}
  </section>;
}
