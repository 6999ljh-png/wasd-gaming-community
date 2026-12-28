import {useEffect,useState} from 'react';
import {ChartNoAxesColumn,Check,Clock3,Plus,RotateCw,X} from 'lucide-react';
import {useHub,type Post} from '../contexts/HubContext';
import {type PollDraft,type PollResult,type PollSummary} from '../utils/poll';
import {displayTime} from '../utils/rally';
import {Sheet,Spinner} from './Surface';
import {CommunityError} from '../utils/communityApi';

export function PollForm({value,change}:{value:PollDraft;change:(value?:PollDraft)=>void}){
  const {l}=useHub();
  const update=(patch:Partial<PollDraft>)=>change({...value,...patch});
  return <section className="poll-build" aria-label={l('投票设置','Poll settings','投票設定')}>
    <header><ChartNoAxesColumn size={18}/><b>{l('发起投票','Create poll','發起投票')}</b>
      <button type="button" className="text-link" onClick={()=>change()}>{l('移除投票','Remove poll','移除投票')}</button></header>
    <input className="field" value={value.question} maxLength={100} aria-label={l('投票问题','Question','投票問題')}
      placeholder={l('问问大家，今晚玩什么？','Ask the community…','問問大家，今晚玩什麼？')}
      onChange={e=>update({question:e.target.value})}/>
    {value.options.map((option,i)=>{
      const name=l('选项 ','Choice ','選項 ')+(i+1);
      return <div key={i} className="poll-choice">
        <span>{String.fromCharCode(65+i)}</span>
        <input value={option} maxLength={50} placeholder={name} aria-label={name}
          onChange={e=>update({options:value.options.map((v,j)=>i===j?e.target.value:v)})}/>
        {value.options.length>2&&<button className="tool" type="button" aria-label={l('删除','Remove ','刪除')+name}
          onClick={()=>update({options:value.options.filter((_,j)=>i!==j)})}><X size={15}/></button>}
      </div>;
    })}
    <div className="poll-settings">
      {value.options.length<6&&<button type="button" className="text-link" onClick={()=>update({options:[...value.options,'']})}>
        <Plus size={15}/>{l('添加选项','Add choice','新增選項')}</button>}
      <label><input type="checkbox" checked={value.multiple} onChange={e=>update({multiple:e.target.checked})}/>{l('多选','Multiple','多選')}</label>
      <label><Clock3 size={15}/><select aria-label={l('投票时长','Duration','投票時間')} value={value.hours} onChange={e=>update({hours:Number(e.target.value)})}>
        {[1,6,24,72,168].map(h=><option key={h} value={h}>{h<24?h+l(' 小时',h===1?' hour':' hours',' 小時'):h/24+l(' 天',h===24?' day':' days',' 天')}</option>)}
      </select></label>
    </div>
    <small>{l('发布后题目与选项不可修改。截止前可改投或撤回，投票者名单不公开。','Choices lock at publication. Voters stay private and may change their vote until closing.','發佈後題目與選項不可修改。截止前可改投或撤回，投票者名單不公開。')}</small>
  </section>;
}
export function PollPreview({poll}:{poll:PollDraft}){
  const {l}=useHub();
  return <section className="poll-panel">
    <header><ChartNoAxesColumn size={17}/>{poll.multiple?l('多选投票','Multiple choice','多選投票'):l('单选投票','Single choice','單選投票')}</header>
    <h3>{poll.question}</h3>
    {poll.options.map((answer,i)=><div className="poll-option" key={i}><b>{String.fromCharCode(65+i)}</b>{answer}</div>)}
  </section>;
}
export function PollTeaser({post,poll}:{post:Post;poll:PollSummary}){
  const {l,go}=useHub();
  return <button className="poll-teaser" onClick={()=>go('post',post.id)}>
    <ChartNoAxesColumn size={20}/>
    <span>{post.autoTitle||post.title!==poll.question?poll.question:poll.ends>Date.now()?l('参与投票','Vote','參與投票'):l('查看结果','Results','查看結果')}</span>
    <small>{poll.voters}{l(' 人参与',' voters',' 人參與')} · {poll.ends>Date.now()?l('投票中','Open','投票中'):l('已结束','Closed','已結束')}</small>
  </button>;
}

export function Ballot({post,initial}:{post:Post;initial:PollSummary}){
  const {api,user,l,language,member,errorText,notify,setPosts}=useHub();
  const [poll,set]=useState<PollResult>(),[chosen,mark]=useState<number[]>([]);
  const [error,warn]=useState(''),[saving,save]=useState(false),[confirm,ask]=useState(false);
  const [show,see]=useState(false),[epoch,retry]=useState(0);
  const path='/posts/'+encodeURIComponent(post.id)+'/poll';
  const owner=user?.id===post.userId;
  useEffect(()=>{
    let current=true;
    warn('');
    void api<{poll:PollResult}>(path).then(({poll})=>{
      if(current){set(poll);mark(poll.mine);see(poll.closed||!!poll.mine.length);}
    }).catch(()=>current&&warn(errorText));
    return ()=>{current=false;};
  },[api,path,epoch,errorText]);
  useEffect(()=>{
    if(!poll||poll.closed)return;
    // Use the remaining time at the server to avoid repeated requests if
    // a device's wall clock is ahead or behind by hours.
    const deadline=Date.now()+Math.max(0,poll.ends-poll.now);
    const refresh=()=>{if(document.visibilityState==='visible'&&Date.now()>=deadline)retry(v=>v+1);};
    const timer=window.setTimeout(refresh,Math.max(500,poll.ends-poll.now+150));
    document.addEventListener('visibilitychange',refresh);
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',refresh);};
  },[poll]);
  async function send(action:'vote'|'withdraw'|'close'){
    if(saving)return;
    save(true);warn('');
    try{
      const {poll}=await api<{poll:PollResult}>(path+(action==='close'?'/close':''),
        action==='vote'?{choices:chosen}:action==='close'?{}:undefined,action==='vote'?'PUT':action==='close'?'POST':'DELETE');
      set(poll);mark(poll.mine);see(action!=='withdraw');
      setPosts(old=>old.map(p=>p.id===post.id?{...p,poll:{...initial,voters:poll.voters,ends:poll.ends}}:p));
      notify(action==='close'?l('投票已结束','Poll closed','投票已結束'):action==='vote'?l('投票已提交','Vote saved','已投票'):l('已撤回投票','Vote withdrawn','已撤回投票'));
    }catch(e){
      if(e instanceof CommunityError&&e.status===409){retry(n=>n+1);notify(l('投票状态已变更。','Poll updated.','投票狀態已改變。'));}
      else warn(e instanceof CommunityError&&e.status===423?l('禁言期间无法投票。','Voting is paused.','禁言期間無法投票。'):errorText);
    }finally{save(false);ask(false);}
  }
  const data=poll||initial;
  const closed=poll?.closed??(data.ends<=Date.now());
  const results=!!poll&&(closed||show);
  function select(i:number){
    mark(old=>!data.multiple?[i]:old.includes(i)?old.filter(n=>n!==i):[...old,i].sort());
  }
  return <section className="poll-panel" aria-label={l('社区投票','Community poll','社群投票')}>
    <header><ChartNoAxesColumn size={17}/>{data.multiple?l('多选','Multiple choice','多選'):l('单选','Single choice','單選')}
      <span>{data.voters}{l(' 人参与',' voters',' 人參與')}</span>
      <button className="tool" disabled={saving} aria-label={l('刷新投票','Refresh poll','重新整理投票')} onClick={()=>retry(n=>n+1)}><RotateCw size={15}/></button>
    </header>
    {(post.autoTitle||post.title!==data.question)&&<h3>{data.question}</h3>}
    {data.options.map((option,i)=>{
      const picked=(results?poll.mine:chosen).includes(i),votes=poll?.counts[i]||0;
      const percent=data.voters?Math.round(100*votes/data.voters):0;
      return <button key={i} className="poll-option" disabled={!poll||results||saving} aria-pressed={picked}
        onClick={()=>select(i)}>
        {results&&<i style={{width:percent+'%'}}/>}
        <b>{picked?<Check size={14}/>:String.fromCharCode(65+i)}</b>
        <span>{option}</span>{results&&<strong>{votes} · {percent}%</strong>}
      </button>;
    })}
    {error&&<div role="alert" className="form-error">{error}</div>}
    {poll&&!closed&&<div className="poll-actions">
      {results?<button className="btn soft" disabled={saving} onClick={()=>see(false)}>
        {poll.mine.length?l('改投','Change vote','改投'):l('去投票','Vote','去投票')}</button>:
        <button className="btn solid" disabled={saving||!chosen.length} onClick={()=>member(()=>void send('vote'))}>
          {saving?<Spinner/>:<Check size={15}/>}{l('提交投票','Submit vote','提交投票')}</button>}
      {!results&&<button className="text-link" disabled={saving} onClick={()=>see(true)}>{l('查看结果','Results','查看結果')}</button>}
      {poll.mine.length>0&&<button className="text-link" disabled={saving} onClick={()=>void send('withdraw')}>{l('撤回投票','Withdraw','撤回投票')}</button>}
    </div>}
    <footer><Clock3 size={13}/>{closed?l('投票已结束','Closed','投票已結束'):displayTime(data.ends,language)+l(' 截止',' · closes',' 截止')}
      {owner&&!closed&&<button className="text-link" disabled={saving} onClick={()=>ask(true)}>{l('提前结束','Close early','提前結束')}</button>}</footer>
    {!!results&&data.multiple&&<small>{l('百分比按参与人数计算，可多选。','Percentages count voters. Multiple answers allowed.','百分比依參與人數計算，可多選。')}</small>}
    {confirm&&<Sheet title={l('提前结束投票？','Close poll now?','提前結束投票？')} onClose={()=>ask(false)}>
      <p>{l('结束后无法继续投票或修改选择。','Votes will be final. This cannot be undone.','結束後無法繼續投票或修改選擇。')}</p>
      <button className="btn solid" disabled={saving} onClick={()=>void send('close')}>{l('确认结束','Close poll','確認結束')}</button>
    </Sheet>}
  </section>;
}
