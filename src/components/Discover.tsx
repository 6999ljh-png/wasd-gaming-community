import {useGameSignal} from '../hooks/useFeedAttention';
import { useEffect, useRef, useState } from 'react';
import { BellRing, BookOpen, CalendarDays, CheckCheck, ChevronRight, Search } from 'lucide-react';
import {StoryNotice} from './FriendStories';
import {useCommunity} from '../contexts/CommunityContext';
import {useTeam} from '../contexts/DuoContext';
import {formatWasdNumber,parseWasdNumber} from '../utils/wasdNumber.mts';
import { type Player, type Notice, useHub } from '../contexts/HubContext';
import { timeAgo, gameFor, gameMatches, gameTitle, games } from '../utils/games';
import {usePostPages} from '../hooks/usePostPages';
import { Blank, Sheet, Spinner } from './Surface';
import { GameIcon, Portrait } from './ui/portrait';

export function SearchDialog() {
  const { close, go, players, posts, events, language, l, interests, api } = useHub();
  const [q,setQ] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); },[]);
  const needle = q.normalize('NFKC').trim().replace(/^#\s*/,'').toLowerCase();
  const includes = (...values:string[]) => values.some(value => value?.normalize('NFKC').toLowerCase().includes(needle));
  const foundGames = games.filter(g => gameMatches(g,needle));
  useGameSignal(needle,'search',true);
  const tooManyTerms=!!needle&&new Set(needle.split(/\s+/)).size>8;
  const search=usePostPages(needle&&!tooManyTerms?new URLSearchParams({query:needle}).toString():null,8,250);
  const foundPosts=search.items;
  type Match=Pick<Player,'id'|'wasdNumber'|'name'|'avatar'>;
  const [matches,setMatches]=useState<{query:string;players?:Match[]}>();
  const query=needle.length<=64?needle:'';
  useEffect(()=>{
    if(!query)return;
    let live=true;
    const timer=window.setTimeout(()=>{
      void api<{players:Match[]}>('/players?'+new URLSearchParams({q:query}))
        .then(r=>{if(live)setMatches({query,players:r.players});})
        .catch(()=>{if(live)setMatches({query});});
    },250);
    return ()=>{live=false;window.clearTimeout(timer);};
  },[api,query]);
  const number=parseWasdNumber(query);
  const ready=matches?.query===query;
  const foundPeople=!query?[]:(ready&&matches?.players)||players.filter(p=>
    number?p.wasdNumber===number:includes(p.name)||p.id===query).slice(0,20);
  const matchingIds = new Set(foundGames.map(g=>g.id));
  const foundEvents = events.filter(e => e.status !== 'cancelled' &&
    (includes(e.title,e.game,e.description)||matchingIds.has(gameFor(e.game)?.id||''))).slice(0,12);
  const tags = [...new Set((needle?foundPosts:posts).flatMap(p => p.tags || []))].filter(tag => includes(tag)).slice(0,8);
  return <Sheet title={l('搜索','Search','搜尋')} className="search-sheet" onClose={close}>
    <label className="search-input"><Search size={19}/><input ref={input} type="search" maxLength={80} value={q} onChange={e => setQ(e.target.value)}
      aria-label={l('搜索游戏、帖子、活动、昵称或 WASD 号','Search games, posts, events, names or WASD numbers','搜尋遊戲、貼文、活動、暱稱或 WASD 號')}
      placeholder={l('游戏、帖子、WASD 号…','Games, posts, WASD #…','遊戲、貼文、WASD 號…')}/></label>
    <div className="results">
      {!!tags.length && <div className="tag-list">{tags.map(tag => <button key={tag} onClick={() => go('tag',tag)}>#{tag}</button>)}</div>}
      {!!foundGames.length && <><h3>{l('游戏分区','Game hubs','遊戲分區')}</h3>
        <div className="result-games">{foundGames.map(g =>
          <button key={g.id} onClick={() => {interests.note(g.id,'search');go('game',g.id);}}><span className="cover"><GameIcon game={g}/></span>
            <strong>{gameTitle(g,language)}</strong></button>)}</div></>}
      {!!needle && <>
        {!!foundPeople.length && <h3>{l('玩家','Players','玩家')}</h3>}
        {foundPeople.map(p => <button key={p.id} onClick={() => go('player',p.wasdNumber)}>
          <Portrait name={p.name} avatar={p.avatar} size={34}/><strong>{p.name}</strong><small>{formatWasdNumber(p.wasdNumber)}</small><ChevronRight/></button>)}
        {!!foundEvents.length && <h3>{l('活动','Events','活動')}</h3>}
        {foundEvents.map(e => <button key={e.id} onClick={() => go('events',e.id)}>
          <CalendarDays/><strong>{e.title}</strong><ChevronRight/></button>)}
        {!!foundPosts.length && <h3>{l('帖子','Posts','貼文')}</h3>}
        {foundPosts.map(p => <button key={p.id} onClick={() => go('post',p.id)}>
          <BookOpen/><strong>{p.title}</strong><ChevronRight/></button>)}
        {tooManyTerms&&<p role="status">{l('每次最多搜索 8 个关键词。','Use up to 8 search terms.','每次最多搜尋 8 個關鍵詞。')}</p>}
        {(search.busy||!!query&&!ready)&&<Spinner/>}
        {search.error&&<button onClick={search.retry}>{l('搜索失败，点此重试','Search failed. Retry','搜尋失敗，點此重試')}</button>}
        {search.next&&!search.busy&&<button className="text-link" onClick={search.more}>{l('更多帖子','More posts','更多貼文')}</button>}
        {search.ready&&(!query||ready)&&!tags.length && !foundGames.length && !foundPosts.length && !foundPeople.length && !foundEvents.length &&
          <Blank>{l('没有匹配的结果，换个词试试。','No matches. Try a different search.','沒有符合的結果，換個詞試試。')}</Blank>}
      </>}
    </div>
  </Sheet>;
}

export function NotificationsDialog() {
  const { close, notes, setNotes, api, l, language, go, refresh, run, busy, byId } = useHub();
  useEffect(() => { void refresh(); },[refresh]);
  const {duo,current,showMatch,evening}=useTeam();
  const {stories,refresh:refreshFriends}=useCommunity();
  useEffect(()=>{void refreshFriends();},[refreshFriends]);
  const hasStories=stories.fresh.length>0;
  const search=duo.match.status==='searching'?duo.match:duo.match.status==='idle'?current:null;
  const alert=search?.watchUntil&&gameFor(search.alertGame||'');
  const night=evening.data?.mine;
  const labels: Record<string,string> = {
    comment:l('评论了你的帖子','commented on your post','在你的貼文留言'),
    like:l('赞了你的帖子','liked your post','給你的貼文按讚'),
    join:l('报名了你的活动','joined your event','報名了你的活動'),
    leave:l('取消了报名','left your event','取消了報名'),
    cancel:l('取消了你参加的活动','cancelled your event','取消了你參加的活動'),
    follow:l('关注了你','followed you','關注了你'),
    post_mention:l('在帖子里提到了你','mentioned you in a post','在貼文中提及你'),
    rally_apply:l('申请加入你的队伍','applied to your team','申請加入你的隊伍'),
    rally_reserved:l('预约了你的队伍','reserved a place','預約了你的隊伍'),
    rally_approved:l('同意了你的入队申请','approved your request','同意了你的入隊申請'),
    rally_declined:l('已取消你的申请或留位','released your request or seat','已取消你的申請或留位'),
    rally_closed:l('结束了招募，申请和留位已取消','closed recruitment. Requests and reservations were released','結束了招募，申請和留位已取消'),
    rally_open:l('已开队，点这里进队','opened a squad. Tap to join','已開隊，點這裡入隊'),
    mention:l('在评论中提到了你','mentioned you','在留言中提及你'),
    comment_like:l('赞了你的评论','liked your comment','給你的留言按讚'),
    reply:l('回复了你的评论','replied to your comment','回覆了你的留言'),
  };
  const [filter,choose]=useState('all');
  const kinds=[
    {key:'all',name:l('全部','All','全部')},{key:'new',name:l('未读','Unread','未讀')},
    {key:'discussion',name:l('评论与提及','Discussion','留言與提及')},{key:'likes',name:l('赞','Likes','讚')},
    {key:'people',name:l('关注','Follows','關注')},{key:'events',name:l('活动','Events','活動')}
  ];
  const matches=(n:Notice,k:string)=>k==='all'||(k==='new'?!n.read:k==='discussion'?['comment','reply','mention','post_mention'].includes(n.type):
    k==='likes'?['like','comment_like'].includes(n.type):k==='people'?n.type==='follow':n.type.startsWith('rally_')||['join','cancel','leave'].includes(n.type));
  const filtered=notes.filter(n=>matches(n,filter));
  const showStories=hasStories&&(filter==='all'||filter==='new');
  const unread=Number(hasStories)+notes.filter(n=>!n.read).length;
  function read(note?: Notice) {
    // Navigation belongs to the click, never to a late mark-as-read response.
    if (note?.targetId) go(note.targetId.startsWith('event:') ? 'events' : 'post',note.targetId,note.commentId);
    else if (note?.actorId) go('player',note.actorId);
    if (note?.read) return;
    void run('read',async () => {
      if(!note&&hasStories)await stories.mark(stories.unread);
      if(!note&&!notes.some(n=>!n.read))return;
      await api(note ? '/notifications/' + encodeURIComponent(note.id) + '/read' : '/notifications/read-all',{});
      setNotes(all => all.map(n => !note || note.id === n.id ? {...n,read:true} : n));
    });
  }
  return <Sheet title={l('通知','Notifications','通知')} className="notifications" onClose={close}>
    <button type="button" className="text-link story-push-link" onClick={()=>go('privacy','stories')}>
      <BellRing size={16}/>{l('好友动态推送','Friend story push','好友動態推播')}<ChevronRight size={15}/>
    </button>
    {search?.watchUntil&&<button type="button" className="match-notice" onClick={()=>showMatch(search.ticketId)}>
      <GameIcon game={alert||gameFor(search.game)!}/>
      <span>{alert?gameTitle(alert,language)+l(' · 有人找队友',' · Match alert',' · 有人找隊友'):
        l('已开启匹配提醒','Match alerts on','已開啟配對提醒')}</span><ChevronRight size={16}/>
    </button>}
    {night&&<button type="button" className="match-notice" onClick={()=>go('home')}>
      <CalendarDays size={18}/><span>{gameTitle(gameFor(night.game)!,language)} · {l('晚间预约','Evening booking','晚間預約')} {new Date(night.starts+28800000).toISOString().slice(5,16).replace('T',' ')} UTC+8</span><ChevronRight size={16}/>
    </button>}
    {!notes.length&&!hasStories ? !search?.watchUntil&&!night&&<Blank>{l('暂时没有通知。','Nothing new yet.','暫時沒有通知。')}</Blank> : <>
      <button className="text-link" onClick={() => read()} disabled={busy.includes('read') || !unread}>
        <CheckCheck size={16}/>{l('全部已读','Mark all read','全部已讀')}</button>
      <div className="chips notification-groups">
        {kinds.map(k=><button key={k.key} aria-pressed={filter===k.key} onClick={()=>choose(k.key)}>{k.name}
          {k.key==='new'?' '+unread:''}</button>)}
      </div>
      <div className="notes-list">
        {showStories&&<StoryNotice/>}
        {!filtered.length&&!showStories&&<Blank>{l('这个分类下没有通知。','No notifications in this category.','此分類暫無通知。')}</Blank>}
        {filtered.map(note => {
          const player = byId.get(note.actorId);
          const name = player?.name || note.actorName;
          return <button key={note.id} className={note.read ? '' : 'unread'} disabled={busy.includes('read')} onClick={() => read(note)}>
            <Portrait name={name} avatar={player?.avatar || note.actorAvatar} size={38}/>
            <span><b>{name}</b> {labels[note.type] || l('与你互动','interacted with you','與你互動')}
              <small>{note.content}</small></span><time>{timeAgo(note.timestamp,language)}</time>
          </button>;
        })}
      </div>
    </>}
  </Sheet>;
}
