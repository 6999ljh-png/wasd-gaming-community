import {contentProblem} from './ContentChecks';
import { useEffect, useState, type FormEvent } from 'react';
import { ImagePlus, Link, Send, X } from 'lucide-react';
import { useHub, type Post } from '../contexts/HubContext';
import { categoryLabel, categories, gameFor, gameTitle } from '../utils/games';
import { useBotCheck } from './BotCheck';
import { CommunityError } from '../utils/communityApi';
import { Sheet, Spinner } from './Surface';
import { GamePicker } from './GamePages';

const accepted = ['image/jpeg','image/png','image/webp','image/gif'];
const maxSize = 5 * 1024 * 1024;
function imageData(file:File) {
  return new Promise<string>((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reader.onabort = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function ImagePicker({ avatar = false, limit, add, setWorking, disabled }: {
  avatar?:boolean; limit:number; add:(images:string[]) => void; setWorking:(state:boolean) => void; disabled:boolean;
}) {
  const { l, api } = useHub();
  const [failure,setFailure] = useState('');
  async function change(files:File[]) {
    if (!files.length) return;
    if (files.length > limit || files.some(f => !accepted.includes(f.type) || f.size > maxSize || f.size === 0)) {
      return setFailure(l('请检查图片数量和格式，每张不超过 5 MB。','Check image count and type. Maximum 5 MB each.','請檢查圖片數量和格式，每張不超過 5 MB。'));
    }
    setWorking(true); setFailure('');
    try {
      const saved = [];
      for (const file of files) {
        const { url } = await api<{url:string}>(avatar ? '/upload/avatar' : '/upload/post-image',{image:await imageData(file)});
        saved.push(url);
      }
      add(saved);
    } catch {
      setFailure(l('图片上传失败，请更换图片或重试。','Upload failed. Try another image.','圖片上傳失敗，請更換圖片或重試。'));
    } finally { setWorking(false); }
  }
  return <>
    <label className="btn soft file-picker">
      <ImagePlus size={17}/>{avatar ? l('上传头像','Upload avatar','上傳頭像') : l('添加图片','Add images','加入圖片')}
      <input type="file" accept={accepted.join(',')} disabled={disabled || limit === 0} multiple={!avatar}
        onChange={e => { void change(Array.from(e.target.files || [])); e.target.value = ''; }}/>
    </label>
    {failure && <small role="alert" className="form-error">{failure}</small>}
  </>;
}

interface Draft {
  title:string; content:string; tags:string; game:string; type:string; videoUrl:string; images:string[];
}
function readDraft(key:string, game:string, type:string): Draft {
  const empty:Draft = { title:'',content:'',tags:'',game,type,videoUrl:'',images:[] };
  try { return JSON.parse(sessionStorage.getItem(key) || 'null') || empty; }
  catch { return empty; }
}

export function CreatePostDialog() {
  const { user, api, preferred, page, id, language, l, go, close, refresh, errorText } = useHub();
  const game = gameFor(preferred || (page === 'game' ? id : ''))?.id || '';
  // A new squad post must never replace an unrelated unfinished draft.
  const recruiting=page==='squads'&&!!game;
  const scope = 'wasd-draft-'+user?.id+(recruiting?'/squad/'+game:'');
  const inTeams=page==='forum'&&(history.state?.feed?.category??id)==='team';
  const [draft,setDraft] = useState(() => readDraft(scope,game,recruiting||inTeams?'team':'discussion'));
  const [posting,setPosting] = useState(false);
  const [uploading,setUploading] = useState(false);
  const [error,setError] = useState('');
  const [withLink,setWithLink] = useState(!!draft.videoUrl);
  const bot=useBotCheck('post');
  const busy = uploading || posting;
  useEffect(() => {
    try {
      if (draft.title || draft.content || draft.tags || draft.videoUrl || draft.images.length) sessionStorage.setItem(scope,JSON.stringify(draft));
      else sessionStorage.removeItem(scope);
    } catch { /* Posting is still available when storage is full. */ }
  },[draft,scope]);
  const patch = (next:Partial<Draft>) => setDraft(prev => ({...prev,...next}));
  async function publish(e:FormEvent) {
    e.preventDefault();
    if (busy || bot.pending || !draft.title.trim() || !draft.content.trim()) return;
    const tags = [...new Set(draft.tags.split(/[\s,#，、]+/).filter(Boolean))];
    if (tags.length > 5 || tags.some(tag => tag.length > 20)) return setError(l('最多 5 个标签，每个不超过 20 个字。','Use at most 5 tags, 20 characters each.','最多 5 個標籤，每個不超過 20 個字。'));
    if (draft.videoUrl && !draft.videoUrl.startsWith('https://')) return setError(l('请使用 HTTPS 链接。','Please use HTTPS.','請使用 HTTPS 連結。'));
    setPosting(true); setError('');
    try {
      const { post } = await api<{post:Post}>('/posts',{
        title:draft.title.trim(),content:draft.content.trim(),gameName:gameFor(draft.game)?.title || '',type:draft.type,
        images:draft.images,tags,videoUrl:draft.videoUrl.trim(),turnstile:bot.turnstile,
      });
      try{sessionStorage.removeItem(scope);}catch{ /* The server has already published the post. */ }
      await refresh();
      go('post',post.id);
    } catch(err) {
      const blocked=contentProblem(err,l);
      setError(bot.onFailure(err)?l('发帖较频繁，请完成安全验证。','Complete the security check to post.','發帖較頻繁，請完成安全驗證。'):
        blocked?blocked:
        err instanceof CommunityError&&err.status===403&&draft.images.length?l('图片已过期或不可用，请移除后重新上传。','An image expired or is unavailable. Remove it and upload again.','圖片已過期或無法使用，請移除後重新上傳。'):
        err instanceof CommunityError&&err.status===423?l('禁言期间无法发帖。','Posting is paused while muted.','禁言期間無法發文。'):
        err instanceof CommunityError&&err.status===429?l('发帖较频繁，请稍后再试。','Please wait before posting again.','發文較頻繁，請稍後再試。'):errorText);
    }
    finally { setPosting(false); }
  }
  return <Sheet title={l('发布新帖','New post','發表新貼文')} onClose={() => { if (!busy) close(); }} className="write-sheet">
    <form className="stack" onSubmit={publish}>
      {recruiting?<div className="recruit-context">
        <b>{gameTitle(gameFor(game)!,language)} · {categoryLabel('team',language)}</b>
        <p>{l('帖子将公开发布。发布后，可在帖子里确认关联本局小队。','Posts are public. After publishing, choose whether to attach this squad.','貼文將公開發佈。發佈後，可在貼文中確認關聯本局小隊。')}</p>
      </div>:<div className="form-cols">
        <GamePicker game={draft.game} onChange={game => patch({game})} optional/>
        <label>{l('分类','Category','分類')}<select className="field" value={draft.type} onChange={e => patch({type:e.target.value})}>
          {categories.slice(1).map(key => <option value={key} key={key}>{categoryLabel(key,language)}</option>)}
        </select></label>
      </div>}
      <label>{l('标题','Title','標題')}
        <input className="field" required maxLength={100} value={draft.title} onChange={e => patch({title:e.target.value})}
          placeholder={l('给帖子起个标题','Give your post a title','給貼文取個標題')}/></label>
      <label>{l('正文','Body','內文')}
        <textarea className="field" required maxLength={5000} rows={5} value={draft.content} onChange={e => patch({content:e.target.value})}
          placeholder={l('分享心得，或告诉大家你想找怎样的队友…','Share a tip or find your next teammate…','分享心得，或說說你想找怎樣的隊友…')}/></label>
      <label>{l('标签','Tags','標籤')}
        <input className="field" value={draft.tags} onChange={e => patch({tags:e.target.value})}
          placeholder={l('空格分隔，最多 5 个','Up to 5, separated by spaces','空格分隔，最多 5 個')}/></label>
      {!!draft.images.length && <div className="upload-strip">{draft.images.map((url,i) => <div key={url}>
        <img src={url} alt=""/><button className="tool" type="button" disabled={busy}
          aria-label={l('移除图片','Remove image','移除圖片') + (i+1)}
          onClick={() => patch({images:draft.images.filter((_,n) => i !== n)})}><X size={13}/></button></div>)}</div>}
      <div className="upload-tools">
        <ImagePicker limit={4-draft.images.length} disabled={busy} setWorking={setUploading}
          add={urls => patch({images:[...draft.images,...urls]})}/>
        <button className="btn soft" type="button" aria-pressed={withLink} disabled={busy} onClick={() => {
          setWithLink(!withLink); if (withLink) patch({videoUrl:''});
        }}><Link size={16}/>{l('视频链接','Video link','影片連結')}</button>
        <small>{draft.images.length}/4 · 5 MB</small>
      </div>
      {withLink && <input type="url" aria-label={l('视频链接','Video link','影片連結')} className="field" maxLength={2048}
        placeholder="https://" value={draft.videoUrl} onChange={e => patch({videoUrl:e.target.value})}/>}
      {draft.images.length>0&&<small>{l('图片发帖后公开，未发布的图片会在 24 小时后过期。','Images are public once posted. Draft images expire in 24 hours.','圖片發文後公開，未發表的圖片會在 24 小時後過期。')}</small>}
      {bot.check}
      {error && <p role="alert" className="form-error">{error}</p>}
      <div className="between"><small>{l('草稿保存在此标签页','Draft saved in this tab','草稿儲存在此分頁')}</small>
        <button className="btn solid" disabled={busy || bot.pending || !draft.title.trim() || !draft.content.trim()}>
          {busy ? <Spinner/> : <Send size={16}/>}{l('发布','Publish','發佈')}</button></div>
    </form>
  </Sheet>;
}
