import {useContext,useEffect,useRef,useState,type FormEvent} from 'react';
import {ArrowUpRight,ChartNoAxesColumn,Check,ChevronDown,RefreshCw,Reply,Send,Trash2,X} from 'lucide-react';
import {useHub,type Author} from '../contexts/HubContext';
import {TimelineStats} from '../hooks/useCommunityStats';
import {CommunityError} from '../utils/communityApi';
import {gameFor,gameTitle,timeAgo} from '../utils/games';
import {contentProblem} from './ContentChecks';
import {ReportButton} from './SafetyActions';
import {Copy,Sheet,Spinner,useMountedRef} from './Surface';
import {GameIcon,Portrait} from './ui/portrait';
import {NewsMatch,usePlayerTopic} from './NewsActions';
import type {Article,NewsDraft as Draft,Visibility} from './GameNews';
import '../styles/news-discussion.css';

type Ballot={counts:number[];mine:number|null};
type Comment={id:string;author:Author;createdAt:string;content:string;reply?:{id:string;name:string;content:string}};
type Thread={article:Article;utcOffset:number;poll:Ballot;total:number;next:string|null;replies:Comment[]};
const empty=():Draft=>({content:'',client:crypto.randomUUID()});

function Vote({poll,choose,disabled}:{poll:Ballot;choose:(choice:number|null)=>void;disabled:boolean}){
  const {l,user}=useHub();
  const muted=!!user?.mutedUntil&&user.mutedUntil>Date.now();
  const total=poll.counts.reduce((n,v)=>n+v,0);
  const options=[l('现在就玩','Play now','現在就玩'),l('晚点再约','Play later','晚點再約'),l('先围观','Just looking','先觀望')];
  return <section className="news-ballot">
    <div><ChartNoAxesColumn size={18}/><h3>{l('看完快讯，你打算什么时候玩？','When would you play?','看完快訊，你打算什麼時候玩？')}</h3></div>
    <div className="news-choices">
      {options.map((label,i)=>{
        const selected=poll.mine===i,amount=poll.counts[i];
        const percent=total?Math.round(100*amount/total):0;
        return <button key={i} type="button" disabled={disabled||muted} aria-pressed={selected} onClick={()=>choose(selected?null:i)}>
          <span>{selected&&<Check size={14}/>}{label}</span>
          {total>0&&<><small>{amount} {l('票','votes','票')} · {percent}%</small>
            <progress max={total} value={amount} aria-label={label}/></>}
        </button>;
      })}
    </div>
    <footer aria-live="polite">
      <span>{total?total+l(' 人参与',' voters',' 人參與'):l('投下第一票','Cast the first vote','投下第一票')}
        {' · '}{l('不公开投票人','Private ballots','不公開投票人')}</span>
      {poll.mine!==null&&<button type="button" className="text-link" disabled={disabled} onClick={()=>choose(null)}>
        {l('撤回投票','Withdraw vote','撤回投票')}</button>}
    </footer>
  </section>;
}

export function NewsDiscussion({thread,visibility}:{thread:NonNullable<Visibility['thread']>;visibility:Visibility}){
  const {layout,owner,topic}=thread;
  const {api,user,signInToNews,l,language,interests,errorText}=useHub();
  const game=gameFor(thread.game)!;
  const question=usePlayerTopic(game.id);
  const record=useContext(TimelineStats);
  const path='/forum/news/'+game.id+'/'+topic;
  const url=location.origin+location.pathname+'#'+path;
  const key=owner+path;
  const [data,set]=useState<Thread>(),[busy,wait]=useState('load'),[error,warn]=useState('');
  const article=data?.article||thread.article;
  const [draft,edit]=useState<Draft>(()=>visibility.drafts.get(key)||empty());
  const [confirm,ask]=useState('');
  const input=useRef<HTMLTextAreaElement>(null);
  const mounted=useMountedRef(),changed=useRef(false),request=useRef(false);
  const writing=!!busy&&!['load','more'].includes(busy);
  const muted=!!user?.mutedUntil&&user.mutedUntil>Date.now();
  const signIn=()=>{visibility.leave();signInToNews(game.id,topic);};
  const update=(next:Draft)=>{
    // Retry the exact request after a lost response. An edited message
    // or a different parent is a new submission and needs its own nonce.
    if(next.sent&&(next.content!==draft.content||next.parent?.id!==draft.parent?.id))
      next={...next,sent:false,client:crypto.randomUUID()};
    if(next.content||next.parent)visibility.drafts.set(key,next);
    else visibility.drafts.delete(key);
    edit(next);
  };
  function message(error:unknown){
    const status=error instanceof CommunityError?error.status:0;
    if(status===429)return l('操作太快，请稍后重试。','Please try again in a moment.','操作太快，請稍後重試。');
    if(status===423)return l('禁言期间无法参与。','You are currently muted.','禁言期間無法參與。');
    if(status===404&&!data)return l('找不到这条快讯，关闭后可在「全部资讯」查看最新公告。','This story is unavailable. Close this window and open All news for recent updates.','找不到這條快訊，關閉後可在「全部資訊」查看最新公告。');
    if(status===409||status===404)return l('内容已变化，请刷新后重试。','The discussion changed. Refresh and retry.','內容已變更，請重新整理後重試。');
    return contentProblem(error,l)||errorText;
  }
  async function load(cursor?:string){
    const result=await api<Thread>(path+(cursor?'?before='+encodeURIComponent(cursor):''));
    if(!mounted.current)return;
    if(thread.article&&(result.total!==thread.article.replies||result.poll.counts.reduce((a,b)=>a+b,0)!==thread.article.voters))changed.current=true;
    set(previous=>!cursor||!previous?result:{...result,replies:[...previous.replies,...result.replies]});
  }
  async function run(kind:string,action:()=>Promise<void>){
    if(request.current)return;
    request.current=true;wait(kind);warn('');ask('');
    try{await action();}
    catch(e){if(mounted.current)warn(message(e));}
    finally{request.current=false;if(mounted.current)wait('');}
  }
  const refresh=()=>void run('load',()=>load());
  // The parent keys the sheet by account and article. Preserve a typed
  // reply through vote changes, manual refreshes and nested report sheets.
  useEffect(refresh,[]);
  function vote(choice:number|null){
    if(!user)return signIn();
    void run('vote',async()=>{
      const {poll}=await api<{poll:Ballot}>(path+'/vote',{choice,owner:user.id},'PUT');
      changed.current=true;
      set(prev=>prev&&{...prev,poll});
    });
  }
  function publish(e:FormEvent){
    e.preventDefault();
    if(!user||!draft.content.trim()||muted)return;
    void run('post',async()=>{
      update({...draft,sent:true});
      await api(path+'/replies',{owner:user.id,content:draft.content,client:draft.client,replyTo:draft.parent?.id});
      changed.current=true;
      update(empty());
      await load();
    });
  }
  function remove(id:string){
    void run('remove',async()=>{
      await api(path+'/replies/'+id,undefined,'DELETE');
      changed.current=true;
      set(prev=>prev&&{...prev,total:Math.max(0,prev.total-1),replies:prev.replies.filter(r=>r.id!==id)
        .map(r=>r.reply?.id===id?{...r,reply:undefined}:r)});
      if(draft.parent?.id===id)update({...draft,parent:undefined});
    });
  }
  return <Sheet title={l('快讯讨论','News discussion','快訊討論')} className="news-thread"
    onClose={()=>{if(!writing)visibility.close(changed.current);}}>
    <div className="news-thread-scroll">
      {article&&<div className="news-context">
        <div><GameIcon game={game}/><b>{gameTitle(game,language)}</b>
          <NewsMatch game={game} layout={layout} leave={()=>visibility.leave(changed.current)} disabled={writing}/>
        </div>
        <a href={article.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" onClick={()=>{
          visibility.mark(article.url);record?.('readNews',game.id,undefined,layout);interests.note(game.id,'read');
        }}>{article.title} <ArrowUpRight size={15}/></a>
        <small>{l('官方原文','Official source','官方原文')} · <time dateTime={new Date(article.published).toISOString()}>
          {new Intl.DateTimeFormat(language,{timeZone:'UTC',dateStyle:'medium'}).format(article.published+(data?.utcOffset??thread.utcOffset??0)*3600000)}
        </time></small>
        <p><b>{l('玩家话题','For players','玩家話題')}</b>{question}</p>
      </div>}
      {!data&&busy&&<Spinner/>}
      {data&&<>
        <Vote poll={data.poll} choose={vote} disabled={!!busy}/>
        <div className="news-responses">
          <h3>{l('玩家讨论','Discussion','玩家討論')} {!!data.total&&<span>{data.total}</span>}</h3>
          <Copy compact text={url} label={l('复制讨论链接','Copy discussion link','複製討論連結')}/>
          <button className="tool" type="button" disabled={!!busy} aria-label={l('刷新讨论','Refresh discussion','重新整理討論')} onClick={refresh}>
            <RefreshCw size={16} className={busy==='load'?'animate-spin':''}/></button>
        </div>
        {!data.total&&<p className="news-first">{l('说说你的看法，或约个队友一起试试。','Share your take or invite a teammate.','說說你的想法，或約個隊友一起試試。')}</p>}
        {data.replies.map(row=><article className="news-response" key={row.id}>
          <Portrait {...row.author} size={32}/>
          <div>
            <div className="news-who"><b>{row.author.name}</b><time dateTime={row.createdAt}>{timeAgo(row.createdAt,language)}</time></div>
            {row.reply&&<blockquote><b>{row.reply.name}</b> · {row.reply.content}</blockquote>}
            <p>{row.content}</p>
            {user&&<div className="news-reply-actions">
              {confirm===row.id?<><button type="button" onClick={()=>ask('')}>{l('取消','Cancel','取消')}</button>
                <button type="button" className="danger-text" onClick={()=>remove(row.id)}>{l('确认删除','Confirm deletion','確認刪除')}</button></>:<>
                {!muted&&<button type="button" disabled={!!busy} onClick={()=>{
                  update({...draft,parent:{id:row.id,name:row.author.name}});input.current?.focus();
                }}><Reply size={15}/>{l('回复','Reply','回覆')}</button>}
                {row.author.id===user.id?<button type="button" aria-label={l('删除留言','Delete reply','刪除留言')} disabled={!!busy}
                  onClick={()=>ask(row.id)}><Trash2 size={15}/></button>:
                  <ReportButton kind="comment" target={row.id} peer={row.author.id} compact/>}
              </>}
            </div>}
          </div>
        </article>)}
        {data.next&&<button type="button" className="news-earlier" disabled={!!busy}
          onClick={()=>void run('more',()=>load(data.next!))}>{l('更早的留言','Older replies','更早的留言')}<ChevronDown size={15}/></button>}
      </>}
    </div>
    {error&&<p role="alert" className="form-error">{error} <button type="button" onClick={refresh} className="text-link">
      {l('刷新讨论','Reload discussion','重新整理討論')}</button></p>}
    {data&&<div className="news-compose">
      {!user?<button className="btn solid" type="button" onClick={signIn}>{l('登录后参与投票和讨论','Sign in to vote and reply','登入後參與投票和討論')}</button>:
        muted?<p>{l('禁言期间无法留言。','You are currently muted.','禁言期間無法留言。')}</p>:
        <form onSubmit={publish}>
          {draft.parent&&<button type="button" className="news-cancel" disabled={writing}
            aria-label={l('取消回复','Cancel reply','取消回覆')} onClick={()=>update({...draft,parent:undefined})}>
            {l('回复 ','Replying to ','回覆 ')}{draft.parent.name}<X size={15}/></button>}
          <div>
            <textarea className="field" ref={input} rows={2} aria-label={l('快讯留言','News reply','快訊留言')}
              maxLength={500} disabled={busy==='post'} placeholder={l('聊聊这条快讯…','Join the discussion…','聊聊這條快訊…')}
              value={draft.content} onChange={e=>update({...draft,content:e.target.value})}/>
            <button className="btn solid" type="submit" disabled={!!busy||!draft.content.trim()} aria-label={l('发送留言','Send reply','傳送留言')}>
              {busy==='post'?<Spinner/>:<Send size={18}/>}</button>
          </div>
          {draft.content.length>=420&&<small>{draft.content.length}/500</small>}
        </form>}
    </div>}
  </Sheet>;
}
