import {useEffect,useState} from 'react';
import {Check,ChevronRight,Link2,Radio,RefreshCw} from 'lucide-react';
import {useHub,type Post} from '../contexts/HubContext';
import {useCommunity} from '../contexts/CommunityContext';
import {useTeam} from '../contexts/DuoContext';
import {CommunityError} from '../utils/communityApi';
import {gameFor} from '../utils/games';
import {type Region} from '../utils/duoPrefs';
import {SquadLabel} from './Squads';
import {RecruitNote} from './SquadRecruitTool';
import {Sheet,Spinner} from './Surface';

type Advert={offer:string;capacity:number;members:number;mode:string;game:string;region:Region;requireMic:number};
type Intent={action:'join';card:Advert}|{action:'recruit';room:string;version:number};

// List badges are hints. The detail view refreshes just this post, and the
// confirmation keeps the original offer even if a new squad is linked later.
export function Recruitment({post}:{post:Post}){
  const {api,l,user,go,notify,errorText,refresh}=useHub();
  const {squad,refreshParty}=useCommunity();
  const {active,outgoing}=useTeam();
  const [card,set]=useState<Advert|null>(),[intent,choose]=useState<Intent>();
  const [mic,talk]=useState(false),[busy,wait]=useState(false);
  const [failed,offline]=useState(false),[attempt,refetch]=useState(0),[error,warn]=useState('');
  const retry=()=>refetch(n=>n+1);
  const mine=user?.id===post.userId;
  const blocked=!!user?.mutedUntil&&user.mutedUntil>Date.now();
  const canAttach=mine&&!!squad?.canRecruit&&squad.members<squad.capacity&&!squad.recruitment
    &&gameFor(post.gameName)?.id===squad.game&&!blocked;
  const existing=!!squad?.recruitment&&squad.recruitment===post.id;
  useEffect(()=>{
    let live=true,loading=false;
    const load=async()=>{
      if(!live||loading||document.hidden)return;
      loading=true;
      try{
        const res=await api<{card:Advert|null}>('/squads/recruiting?post='+encodeURIComponent(post.id));
        if(live){set(res.card);offline(false);}
      }catch{if(live)offline(true);}
      finally{loading=false;}
    };
    void load();
    const timer=window.setInterval(load,15000);
    window.addEventListener('online',load);
    document.addEventListener('visibilitychange',load);
    return ()=>{live=false;clearInterval(timer);window.removeEventListener('online',load);document.removeEventListener('visibilitychange',load);};
  },[api,post.id,attempt,existing]);
  const busyElsewhere=!!(squad||active||outgoing);
  const stale=intent?.action==='join'?intent.card.offer!==card?.offer||busyElsewhere||blocked:
    intent?.action==='recruit'&&(!canAttach||squad?.id!==intent.room||squad.version!==intent.version);
  const staleText=l('招募或队伍状态已变化，请关闭后重新查看。','Recruitment or team status changed. Close and check again.','招募或隊伍狀態已變更，請關閉後重新查看。');
  const attach=l('关联我的小队','Link my squad','關聯我的小隊');
  const join=l('加入小队','Join squad','加入小隊');
  const back=l('返回小队','My squad','返回小隊');
  function begin(request:Intent){warn('');talk(false);choose(request);}
  async function confirm(){
    if(!intent||stale||failed||busy)return;
    wait(true);warn('');
    try{
      if(intent.action==='join'){
        await api('/squads/enter',{action:'join',offer:intent.card.offer,mic});
        refreshParty();choose(undefined);go('squads');
      }else{
        await api('/squads/update',{...intent,post:post.id});
        refreshParty();choose(undefined);notify(l('已关联招募帖','Squad linked','已關聯招募貼文'));
        retry();
      }
      void refresh();
    }catch(e){
      refreshParty();retry();
      const status=e instanceof CommunityError?e.status:0;
      warn(status===409?staleText:status===423?l('账号暂时受限','Account restricted','帳號暫時受限'):
        status===429?l('操作频繁，稍后再试','Please wait before retrying','操作頻繁，稍後再試'):errorText);
    }finally{wait(false);}
  }
  const needsMic=intent?.action==='join'&&!!intent.card.requireMic;
  if(!card&&!canAttach&&!intent&&!post.recruitment&&!existing)return null;
  return <>
    {failed?<button className="text-link recruit-retry" onClick={retry}>
      <RefreshCw size={15}/>{l('重试加载招募','Reload recruitment','重新載入招募')}</button>:
      card?<section className="recruit-entry">
        <div className="recruit-info">
          <strong><Radio size={17}/>{l('小队招募中','Recruiting','小隊招募中')} · {card.members}/{card.capacity}</strong>
          <SquadLabel item={card}/>
        </div>
        {squad?<button className="btn soft" onClick={()=>go('squads')}>
          {existing?back:l('我的小队','My squad','我的小隊')}<ChevronRight size={15}/></button>:
          busyElsewhere||blocked?<p>{blocked?l('账号暂时受限','Account restricted','帳號暫時受限'):
            l('请先结束双排或撤回已发邀请。','Finish your duo or withdraw the invitation first.','請先結束雙排或撤回已發邀請。')}</p>:
            <button className="btn solid" onClick={()=>begin({action:'join',card})}>{join}<ChevronRight size={15}/></button>}
      </section>:canAttach&&squad&&card===null?<section className="recruit-entry">
        <p>{l('让玩家从这篇帖子加入你的公开小队。','Let players join your public squad from this post.','讓玩家從這篇貼文加入你的公開小隊。')}</p>
        <button className="btn soft" onClick={()=>begin({action:'recruit',room:squad.id,version:squad.version})}><Link2 size={16}/>{attach}</button>
      </section>:card===null&&post.recruitment?<p className="recruit-unavailable">{l('本次招募已结束或暂时不可加入。','This squad is no longer available.','本次招募已結束或暫時無法加入。')}</p>:null}
    {intent&&<Sheet title={intent.action==='join'?join:attach} className="sq-sheet recruit-sheet" onClose={()=>{if(!busy)choose(undefined);}}>
      <div className="stack sq-form">
        <strong>{post.title}</strong>
        {intent.action==='join'?<>
          <SquadLabel item={intent.card}/>
          <label className="sq-check"><input type="checkbox" checked={mic} disabled={busy} onChange={e=>talk(e.target.checked)}/>
            {l('我可以在游戏里开麦','I can use in-game voice','我可以在遊戲裡開麥')}</label>
          <p>{l('加入后队友可见你的昵称和头像。游戏 ID 选填，满员且全员准备后才显示。','Members see your name and avatar. Optional game IDs are shown when the full squad is ready.','加入後隊友可見暱稱和頭像。遊戲 ID 選填，滿員且全員準備後才顯示。')}</p>
        </>:<RecruitNote/>}
        {(stale||error||failed)&&<p role="alert" className="form-error">{stale?staleText:error||errorText}</p>}
        <button className="btn solid" disabled={busy||stale||failed||!!needsMic&&!mic} onClick={()=>void confirm()}>
          {busy?<Spinner/>:<Check size={16}/>}{intent.action==='join'?l('确认加入','Confirm join','確認加入'):l('确认关联','Confirm link','確認關聯')}</button>
      </div>
    </Sheet>}
  </>;
}
