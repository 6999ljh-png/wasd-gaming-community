import {formatWasdNumber} from '../utils/wasdNumber.mts';
import {useEffect,useState} from 'react';
import {Check,ChevronLeft,ChevronRight,Plus,Search,UserRoundPlus} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {gameFor,gameTitle} from '../utils/games';
import {Blank,Sheet,Spinner} from './Surface';
import {Portrait} from './ui/portrait';

type Mode='following'|'followers'|'suggested';
type Status={following:boolean;available:boolean};
type Compact=Status&{id:string;wasdNumber:string;name:string;avatar:string;shared:number;games:string[]};
type Counts=Status&{follows:number;followers:number};

function Follow({peer,status,update}:{peer:string;status:Status;update:(v:boolean)=>void}){
  const {api,l,user}=useHub();
  const [busy,wait]=useState(false),[error,fail]=useState(false);
  const next=!status.following;
  async function change(){
    if(busy)return;
    wait(true);fail(false);
    try{
      const result=await api<{following:boolean}>('/connections/'+peer,next?{}:undefined,next?'PUT':'DELETE');
      update(result.following);
    }catch{fail(true);}finally{wait(false);}
  }
  return <div className="follow-toggle">
    <button className={next?'btn soft':'btn soft following'} disabled={busy||next&&(!status.available||(user?.mutedUntil||0)>Date.now())}
      aria-pressed={!next} onClick={()=>void change()}>
      {!next?<Check size={16}/>:status.available?<Plus size={16}/>:null}
      {!next?l('取消关注','Unfollow','取消關注'):status.available?l('关注','Follow','關注'):l('暂不可关注','Unavailable','暫不可關注')}
    </button>
    {error&&<small role="alert">{l('操作失败，请稍后再试','Please try again later','操作失敗，請稍後再試')}</small>}
  </div>;
}

export function People({initial='suggested',close}:{initial?:Mode;close:(changed:boolean)=>void}){
  const {api,language,l,go,user,errorText}=useHub();
  const [mode,view]=useState<Mode>(initial),[query,search]=useState(''),[page,turn]=useState(0);
  const [result,set]=useState<{people:Compact[];more:boolean}>(),[error,fail]=useState(false);
  const [attempt,retry]=useState(0),[changed,change]=useState(false);
  const labels={suggested:l('发现玩家','Discover','發現玩家'),following:l('我的关注','Following','我的關注'),followers:l('关注我的','Followers','關注我的')};
  useEffect(()=>{
    let live=true;
    fail(false);set(undefined);
    const timer=window.setTimeout(()=>{
      const params=new URLSearchParams({view:mode,q:query.trim(),page:String(page)});
      void api<{people:Compact[];more:boolean}>('/connections?'+params).then(r=>{if(live)set(r);}).catch(()=>{if(live)fail(true);});
    },query.trim()?220:0);
    return ()=>{live=false;clearTimeout(timer);};
  },[api,mode,page,query,attempt]);
  return <Sheet title={l('玩家圈','Players','玩家圈')} onClose={()=>close(changed)} className="people-sheet">
    <div className="people-tabs">{(['suggested','following','followers'] as const).map(tab=><button key={tab}
      aria-pressed={mode===tab} onClick={()=>{view(tab);search('');turn(0);}}>{labels[tab]}</button>)}</div>
    <label className="search-input"><Search size={17}/><input maxLength={50} placeholder={l('昵称或 WASD 号','Name or WASD number','暱稱或 WASD 號')}
      value={query} onChange={e=>{search(e.target.value);turn(0);}}/></label>
    {mode==='suggested'&&<p>{l('优先展示和你有共同游戏的玩家。关注后可以在社区查看他们的公开帖子。','Find players who share your games. Follow to see their public posts in your feed.','優先顯示與你有共同遊戲的玩家。關注後可在社群查看公開貼文。')}</p>}
    {error?<div role="alert" className="load-error">{errorText}<button className="text-link" onClick={()=>retry(n=>n+1)}>{l('重试','Retry','重試')}</button></div>:
      !result?<Spinner/>:!result.people.length?<Blank>{l('暂无玩家','No players found','暫無玩家')}</Blank>:
      <div className="people-list">{result.people.map(p=>{
        const games=p.games.filter(g=>user?.gamePreferences?.includes(g));
        const game=gameFor(games[0]||p.games[0]);
        return <div className="person-row" key={p.id}>
          <button onClick={()=>{close(changed);go('player',p.wasdNumber);}}>
            <Portrait size={40} name={p.name} avatar={p.avatar}/>
            <span><strong>{p.name}</strong>{query.trim()?<small>{formatWasdNumber(p.wasdNumber)}</small>:game&&<small>{p.shared>0&&l('同玩 · ','Shared · ','同玩 · ')}{gameTitle(game,language)}</small>}</span>
          </button>
          <Follow peer={p.id} status={p} update={following=>{
            change(true);
            set(old=>old&&{...old,people:old.people.map(person=>person.id===p.id?{...person,following}:person)});
          }}/>
        </div>;
      })}</div>}
    {(!!page||result?.more)&&<div className="between">
      <button className="btn soft" disabled={!result||page<=0} onClick={()=>turn(n=>n-1)}><ChevronLeft size={15}/>{l('上一页','Prev','上一頁')}</button>
      <span>{page+1}</span>
      <button className="btn soft" disabled={!result?.more} onClick={()=>turn(n=>n+1)}>{l('下一页','Next','下一頁')}<ChevronRight size={15}/></button>
    </div>}
  </Sheet>;
}

export function FollowStrip({peer}:{peer:string}){
  const {user,l,api,refresh}=useHub(),mine=user?.id===peer;
  const [status,set]=useState<Counts>(),[mode,show]=useState<Mode>();
  const [attempt,bump]=useState(0);
  useEffect(()=>{
    if(!user)return;
    let live=true;
    void api<Counts>('/connections/'+peer).then(r=>{if(live)set(r);}).catch(()=>{});
    return ()=>{live=false;};
  },[api,peer,user?.id,attempt]);
  if(!user||!status)return null;
  const counts=[l('关注','Following','關注'),l('粉丝','Followers','粉絲')];
  return <div className="follow-strip">
    {mine?<><button onClick={()=>show('following')}><b>{status.follows}</b>{counts[0]}</button>
      <button onClick={()=>show('followers')}><b>{status.followers}</b>{counts[1]}</button>
      <button className="text-link" onClick={()=>show('suggested')}><UserRoundPlus size={15}/>{l('发现玩家','Discover','發現玩家')}</button></>:
      <><span><b>{status.follows}</b>{counts[0]}</span><span><b>{status.followers}</b>{counts[1]}</span>
        <Follow peer={peer} status={status} update={following=>{
          set(old=>old&&{...old,following,followers:Math.max(0,old.followers+Number(following)-Number(old.following))});bump(n=>n+1);
        }}/></>}
    {mode&&<People initial={mode} close={changed=>{show(undefined);if(changed){bump(n=>n+1);void refresh();}}}/>}
  </div>;
}
