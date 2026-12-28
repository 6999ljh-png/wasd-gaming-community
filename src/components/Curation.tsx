import {useEffect,useState} from 'react';
import {ExternalLink,Pin,Search,Sparkles} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {CommunityError} from '../utils/communityApi';
import {displayTime} from '../utils/rally';
import {Panel,Spinner} from './Surface';

type Row={id:string;title:string;name:string;game:string;edited:number|null;created:number;featured:number;pinnedUntil:number};
export function Curation({lock,load,version}:{lock:()=>void;load:()=>Promise<void>;version:object}){
  const {api,l,language,errorText,notify,refresh}=useHub();
  const [query,search]=useState(''),[list,set]=useState<Row[]>(),[busy,wait]=useState(false),[error,warn]=useState('');
  const [attempt,retry]=useState(0);
  useEffect(()=>{
    let live=true;
    const timer=window.setTimeout(()=>{
      void api<{posts:Row[]}>('/admin/curation?q='+encodeURIComponent(query.trim())).then(data=>{
        if(live)set(data.posts);
      }).catch(e=>{
        if(!live)return;
        if(e instanceof CommunityError&&e.status===403)lock();else warn(errorText);
      });
    },query?240:0);
    return ()=>{live=false;clearTimeout(timer);};
  },[query,version,lock,api,errorText,attempt]);
  async function mark(row:Row,action:string){
    if(busy)return;
    wait(true);warn('');
    try{
      await api('/admin/curation/'+encodeURIComponent(row.id),{action,revision:row.edited},'PUT');
      await load();void refresh();
      notify(l('社区展示已更新','Community updated','社群展示已更新'));
    }catch(e){
      if(e instanceof CommunityError&&e.status===403)lock();
      else if(e instanceof CommunityError&&e.status===409){
        warn(l('帖子已变更或置顶已满，请检查最新列表。','Post changed or all three slots are filled. Review the list.','貼文已改變或置頂已滿，請檢查最新清單。'));
        retry(n=>n+1);
      }else warn(errorText);
    }finally{wait(false);}
  }
  return <Panel className="security-panel curation">
    <h2><Sparkles size={18}/>{l('社区推荐','Community picks','社群推薦')}</h2>
    <p className="privacy-note">{l('最多同时置顶 3 篇，每篇保留 7 天。精选长期展示。作者编辑后两者都会取消。',
      'Pin up to three posts for a week each. Features stay until removed. Edits clear both.',
      '最多同時置頂 3 篇，每篇保留 7 天。精選長期展示。作者編輯後兩者都會取消。')}</p>
    <label className="search-input"><Search size={16}/><input type="search" maxLength={100} value={query}
      placeholder={l('搜索标题、作者或帖子 ID','Search by title, author or post ID','搜尋標題、作者或貼文 ID')}
      onChange={e=>{search(e.target.value);set(undefined);warn('');}}/></label>
    {error&&<p role="alert" className="form-error">{error}</p>}
    {!list&&!error&&<Spinner/>}
    {list&&!list.length&&<p className="privacy-note">{l('没有符合条件的帖子。','No matching posts.','沒有符合的貼文。')}</p>}
    {list?.map(row=>{
      const pinned=row.pinnedUntil>Date.now();
      return <div className="curation-row" key={row.id}>
        <div><a href={'/#/post/'+encodeURIComponent(row.id)} target="_blank" rel="noopener noreferrer">{row.title} <ExternalLink size={13}/></a>
          <small>{[row.name,row.game,displayTime(row.created,language)].filter(Boolean).join(' · ')}</small>
          {pinned&&<small>{l('置顶至 ','Pinned until ','置頂至 ')}{displayTime(row.pinnedUntil,language)}</small>}</div>
        <button className="btn" disabled={busy} aria-pressed={pinned} onClick={()=>void mark(row,pinned?'unpin':'pin')}>
          <Pin size={14}/>{pinned?l('取消置顶','Unpin','取消置頂'):l('置顶','Pin','置頂')}</button>
        <button className="btn" disabled={busy} aria-pressed={!!row.featured} onClick={()=>void mark(row,row.featured?'unfeature':'feature')}>
          <Sparkles size={14}/>{row.featured?l('取消精选','Unfeature','取消精選'):l('精选','Feature','精選')}</button>
      </div>;
    })}
  </Panel>;
}
