import {useEffect,useState} from 'react';
import {Check,HandHeart,PauseCircle,Smile,ThumbsUp,UsersRound} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {Panel,Sheet,Spinner} from './Surface';
import {Portrait} from './ui/portrait';
import '../styles/feedback.css';

const choices=['team','kind','calm','guide'] as const;
type Tag=typeof choices[number];
const icons={team:UsersRound,kind:Smile,calm:ThumbsUp,guide:HandHeart};
function useTags(){
  const {l}=useHub();
  return {team:l('配合默契','Team player','配合默契'),kind:l('沟通友好','Friendly','溝通友善'),
    calm:l('心态稳定','Level-headed','心態穩定'),guide:l('热心带新','Helpful mentor','熱心帶新')};
}

export type Feedback={peer:string;name:string;pairedAt:number;commendation?:Tag;pauseUntil?:number};
export function TeammateFeedback({item,reload}:{item:Feedback;reload:()=>void}){
  const {l,api,errorText,notify,user}=useHub();
  const tags=useTags();
  const [open,show]=useState(false),[busy,wait]=useState(false),[error,fail]=useState(false);
  const [tag,select]=useState<Tag|null>(null);
  const paused=!!item.pauseUntil;
  const muted=(user?.mutedUntil||0)>Date.now();
  const title=l('评价队友','Endorse player','評價隊友');
  async function save(pause:boolean){
    if(busy)return;
    wait(true);fail(false);
    try{
      if(pause&&paused)await api('/match/paused/'+item.peer,undefined,'DELETE');
      else await api('/match/feedback',{peer:item.peer,pairedAt:item.pairedAt,...(pause?{pause:true}:{tag})});
      show(false);
      notify(pause?(paused?l('已恢复匹配','Matching resumed','已恢復配對'):l('已暂停匹配 7 天','Paused for 7 days','已暫停配對 7 天')):
        tag?l('好评已保存','Endorsement saved','好評已儲存'):l('好评已撤回','Endorsement removed','好評已撤回'));
      reload();
    }catch{fail(true);reload();}
    finally{wait(false);}
  }
  return <>
    <div className="feedback-row">
      <button className="text-link" onClick={()=>{fail(false);select(item.commendation||null);show(true);}}>
        <ThumbsUp size={15}/>{item.commendation?tags[item.commendation]:title}
      </button>
      {paused&&<small><PauseCircle size={14}/>{l('已暂停匹配','Paused','已暫停配對')}</small>}
    </div>
    {open&&<Sheet title={title} onClose={()=>{if(!busy)show(false);}}>
      <div className="stack">
        <strong className="feedback-name">{item.name}</strong>
        <p>{l('选一项好评，再点一次可撤回。7 天内同一项收到 3 位不同队友认可，才会在名片上展示。移除记录会一并撤回自己的好评。',
          'Pick one, or tap it again to clear. A badge appears after three different teammates choose it within 7 days. Forgetting a teammate removes your endorsement.',
          '選一項好評，再點一次可撤回。7 天內有 3 位不同隊友選擇同一項才會展示。移除記錄會一併撤回自己的好評。')}</p>
        <div className="feedback-tags">{choices.map(v=>{
          const Icon=icons[v];
          return <button className="btn soft" key={v} aria-pressed={v===tag} disabled={busy||muted&&v!==tag}
            onClick={()=>select(v===tag?null:v)}><Icon size={17}/>{tags[v]}{tag===v&&<Check size={15}/>}</button>;
        })}</div>
        <button className="btn solid" onClick={()=>void save(false)} disabled={busy||(item.commendation||null)===tag}>
          {tag||!item.commendation?l('保存好评','Save endorsement','儲存好評'):l('撤回好评','Remove endorsement','撤回好評')}</button>
        <div className="feedback-pause">
          <p>{l('暂停后 7 天内不会在随机匹配和公开招募中遇到对方。好友邀请和房间码仍可用。即使清空记录，也能在隐私设置里解除。',
            'Avoid this player in matchmaking and public lobbies for 7 days. Invites and codes still work. Manage this separately in Privacy even after clearing history.',
            '暫停 7 天內不會在隨機配對和公開招募遇到對方。好友邀請和房間碼仍可用。清空記錄後也能在隱私設定解除。')}</p>
          <button className="btn soft" disabled={busy} onClick={()=>void save(true)}><PauseCircle size={16}/>
            {paused?l('恢复匹配','Resume matching','恢復配對'):l('暂停匹配 7 天','Pause for 7 days','暫停配對 7 天')}</button>
        </div>
        {error&&<p role="alert" className="form-error">{errorText}</p>}
      </div>
    </Sheet>}
  </>;
}

type Paused={peer:string;name:string;avatar:string;expires:number};
export function PausedPlayers(){
  const {l,api,errorText,notify,language}=useHub();
  const [players,set]=useState<Paused[]>(),[retry,attempt]=useState(0),[busy,wait]=useState(''),[error,fail]=useState(false);
  useEffect(()=>{
    let live=true;
    fail(false);
    void api<{players:Paused[]}>('/match/paused').then(r=>{if(live)set(r.players);}).catch(()=>{if(live)fail(true);});
    return ()=>{live=false;};
  },[api,retry]);
  async function resume(peer:string){
    wait(peer);
    try{
      await api('/match/paused/'+peer,undefined,'DELETE');
      set(old=>old?.filter(p=>p.peer!==peer));notify(l('已恢复匹配','Matching resumed','已恢復配對'));
      attempt(n=>n+1);
    }catch{notify(errorText);}
    finally{wait('');}
  }
  return <Panel className="security-panel paused-players">
    <h2><PauseCircle size={18}/>{l('暂停匹配','Paused matches','暫停配對')}</h2>
    {error?<button className="btn soft" onClick={()=>attempt(n=>n+1)}>{l('重试','Retry','重試')}</button>:!players?<Spinner/>:
      !players.length?<p className="privacy-note">{l('可以在最近队友中暂停与某位玩家匹配 7 天。','Pause matching for a week from Recent teammates.','可在最近隊友中暫停與某位玩家配對 7 天。')}</p>:
      players.map(p=><div className="security-row" key={p.peer}>
        <Portrait size={38} name={p.name} avatar={p.avatar}/>
        <div className="security-detail"><strong>{p.name}</strong><small>{l('自动恢复于 ','Resumes ','自動恢復於 ')}{new Date(p.expires).toLocaleDateString(language)}</small></div>
        <button className="btn soft" disabled={!!busy} onClick={()=>void resume(p.peer)}>{l('恢复匹配','Resume','恢復配對')}</button>
      </div>)}
  </Panel>;
}

export function Kudos({peer}:{peer:string}){
  const {l,api}=useHub(),labels=useTags();
  const [result,set]=useState<{peer:string;tags:Tag[]}>();
  useEffect(()=>{
    let live=true;
    void api<{tags:Tag[]}>('/match/kudos/'+peer).then(({tags})=>{if(live)set({peer,tags});}).catch(()=>{});
    return ()=>{live=false;};
  },[api,peer]);
  return result?.peer===peer&&result.tags.length?<div className="feedback-kudos">
    {result.tags.map(tag=><span key={tag}><ThumbsUp size={14}/>{labels[tag]}</span>)}
    <small>{l('近 7 天，至少 3 位队友认可','Endorsed by 3+ teammates this week','近 7 天，至少 3 位隊友認可')}</small>
  </div>:null;
}
