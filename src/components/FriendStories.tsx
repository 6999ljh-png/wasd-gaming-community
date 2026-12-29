import {useRef} from 'react';
import {useStripWheel} from '../hooks/useStripWheel';
import {BellOff,ChevronRight,Plus,Star} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {useCommunity} from '../contexts/CommunityContext';
import {gameFor,gameTitle} from '../utils/games';
import {Portrait} from './ui/portrait';

export function StoryBar({create}:{create:()=>void}){
  const {l,open,user}=useHub();
  const {stories:{groups,mine}}=useCommunity();
  const strip=useRef<HTMLDivElement>(null);
  const privatePost=mine?.items.slice().reverse().find(i=>i.id.startsWith('moment:'));
  const show=!!user&&(!!groups.length||!!privatePost);
  useStripWheel(strip,strip,show);
  if(!user||!show)return null;
  const add=l('发动态','Add post','發動態');
  const mineLabel=l('我的动态','My story','我的動態');
  return <section className="story-bar" aria-label={l('好友动态','Friend stories','好友動態')}>
    <div ref={strip} className="story-strip">
      <div className="story-self">
        <button type="button" className="story-chip" onClick={()=>mine?open('stories',privatePost?.id||mine.start.id):create()}>
          <span className="story-ring" data-state={mine?'seen':'self'}>
            <Portrait name={user.name} avatar={user.avatar} size={52}/>
            {!mine&&<i className="story-plus"><Plus size={14} strokeWidth={3}/></i>}
          </span>
          <span>{mine?mineLabel:add}</span>
        </button>
        {mine&&<button type="button" className="story-plus" aria-label={l('添加新动态','Add another post','新增動態')} onClick={create}><Plus size={14} strokeWidth={3}/></button>}
      </div>
      {groups.map(g=>{
        const f=g.friend!;
        const hint=g.unread?l(g.unread+' 条未读',g.unread+' unread',g.unread+' 則未讀'):l('已读','Seen','已讀');
        return <button type="button" key={g.id} className="story-chip" aria-label={f.name+' · '+hint}
          data-mode={g.mode} title={f.name+' · '+hint} onClick={()=>open('stories',g.start.id)}>
          <span className="story-ring" data-state={g.unread?'unread':'seen'}>
            <Portrait name={f.name} avatar={f.avatar} size={52}/>
            {f.status==='online'&&<i className="story-presence"/>}
            {g.mode==='star'&&<i className="story-favorite"><Star size={11} fill="currentColor"/></i>}
            {g.mode==='quiet'&&<i className="story-favorite quiet"><BellOff size={11}/></i>}
          </span>
          <span>{f.name}</span>
        </button>;
      })}
    </div>
  </section>;
}

export function StoryNotice(){
  const {l,language,open,busy}=useHub();
  const {stories:{unread,fresh}}=useCommunity();
  if(!fresh.length)return null;
  const group=fresh[0],name=group.friend!.name,n=fresh.length;
  const game=gameFor(group.start.game);
  return <button type="button" className="unread story-notice" disabled={busy.includes('read')}
    onClick={()=>open('stories',group.start.id)}>
    <span className="story-stack">
      {fresh.slice(0,2).reverse().map(g=><Portrait key={g.id} size={34} avatar={g.friend!.avatar} name={g.friend!.name}/>)}
    </span>
    <span><b>{n===1?l(name+' 更新了动态',name+' posted',name+' 更新了動態'):
      l(n+' 位好友更新了动态',n+' friends posted',n+' 位好友更新了動態')}</b>
      <small>{n===1&&game?gameTitle(game,language)+' · ':''}
        {l(unread.length+' 条新动态 · 点击查看',unread.length+' new · View stories',unread.length+' 則新動態 · 點擊查看')}</small>
    </span>
    <ChevronRight size={17}/>
  </button>;
}
