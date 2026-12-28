import {useEffect,useState} from 'react';
import {ArrowRight,FilePlus2,Trash2,Cloud,RefreshCw,FileText} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {categoryLabel,gameFor,gameTitle,timeAgo} from '../utils/games';
import {type DraftRef,type SavedDraft} from '../utils/studio';
import {Sheet,Spinner} from './Surface';
import {CommunityError} from '../utils/communityApi';

export function DraftBox({close,choose,dirty,active,forget}:{close:()=>void;choose:(d?:SavedDraft)=>void;dirty:boolean;
  active?:DraftRef;forget:()=>void}){
  const {api,errorText,language,l}=useHub();
  const [rows,list]=useState<SavedDraft[]>(),[loading,wait]=useState(false),[error,warn]=useState('');
  const [remove,del]=useState<SavedDraft>(),[replace,confirm]=useState<SavedDraft|null>(),[retry,bump]=useState(0);
  useEffect(()=>{
    let live=true;
    void api<{drafts:SavedDraft[]}>('/drafts').then(r=>{if(live){list(r.drafts);warn('');}}).catch(()=>{if(live)warn(errorText);});
    return ()=>{live=false;};
  },[api,errorText,retry]);
  function start(row?:SavedDraft){
    if(dirty)confirm(row||null);
    else choose(row);
  }
  async function erase(){
    if(!remove||loading)return;
    wait(true);warn('');
    try{
      await api('/drafts/'+remove.id+'?revision='+remove.revision,undefined,'DELETE');
      list(items=>items?.filter(r=>r.id!==remove.id));
      if(remove.id===active?.id)forget();
    }catch(e){warn(e instanceof CommunityError&&e.status===409?
      l('草稿已更新，请重新载入。','The draft changed. Reload.','草稿已更新，請重新載入。'):errorText);}
    finally{wait(false);del(undefined);}
  }
  return <Sheet title={l('草稿箱','Drafts','草稿匣')} className="draft-box" onClose={()=>{if(!loading)close();}}>
    <div className="stack">
      <p><Cloud size={15}/> {l('仅本人可见，最多 12 篇。每次保存后保留 30 天。','Private to your account. Up to 12 drafts, kept 30 days from the last save.','僅自己可見，最多 12 篇。每次儲存後保留 30 天。')}</p>
      <button type="button" className="btn soft" onClick={()=>start()} disabled={loading}><FilePlus2 size={16}/>{l('写新帖','New post','寫新貼文')}</button>
      {error&&<div className="form-error" role="alert">{error} <button type="button" className="text-link" onClick={()=>bump(v=>v+1)}><RefreshCw size={15}/>{l('刷新','Retry','重新整理')}</button></div>}
      {!rows&&!error?<Spinner/>:rows?.length===0?<p>{l('还没有保存到账号的草稿。','No drafts saved to your account yet.','還沒有儲存到帳號的草稿。')}</p>:
        rows?.map(d=>{
          const g=gameFor(d.value.game),name=d.value.title||d.value.poll?.question||d.value.content||categoryLabel(d.value.type,language);
          return <div className="draft-row" key={d.id}>
            <button type="button" disabled={loading} onClick={()=>start(d)}>
              {d.value.images.length?<img src={d.value.images[0]} alt=""/>:<FileText size={20}/>}
              <span><strong>{name}</strong><small>{g?gameTitle(g,language)+' · ':''}{categoryLabel(d.value.type,language)} · {timeAgo(new Date(d.saved).toISOString(),language)}</small></span>
              <ArrowRight size={16}/>
            </button>
            <button type="button" className="tool" disabled={loading} aria-label={l('删除草稿','Delete draft','刪除草稿')} onClick={()=>del(d)}><Trash2 size={16}/></button>
          </div>;
        })}
    </div>
    {(remove||replace!==undefined)&&<Sheet title={remove?l('删除这篇草稿？','Delete draft?','刪除這篇草稿？'):
      l('放弃当前未保存的内容？','Discard unsaved edits?','放棄目前未儲存的內容？')}
      onClose={()=>{if(!loading){confirm(undefined);del(undefined);}}}>
      <p>{remove?l('已保存的草稿会从账号移除。','This removes the saved copy from your account.','已儲存的草稿將從帳號移除。'):
        l('可以取消并先点「存草稿」，之后再切换。','Cancel and save to Drafts before switching to keep this text.','可取消並先點「存草稿」再切換。')}</p>
      <div className="form-actions">
        <button type="button" className="btn soft" disabled={loading} onClick={()=>{confirm(undefined);del(undefined);}}>{l('取消','Cancel','取消')}</button>
        <button type="button" className="btn danger" disabled={loading} onClick={()=>remove?void erase():choose(replace||undefined)}>{l('确认','Confirm','確認')}</button>
      </div>
    </Sheet>}
  </Sheet>;
}
