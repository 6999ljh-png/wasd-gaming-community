import { ArrowRight,CalendarDays,ChevronRight,Trophy } from 'lucide-react';
import { useHub } from '../contexts/HubContext';
import { Portrait,Sprite } from './ui/portrait';
import { FriendsSidebar } from './FriendsSidebar';
import { Panel } from './Surface';

export function RankingCard() {
  const { players, go,l } = useHub();
  if (!players.length) return null;
  return <Panel className="ranking-widget">
    <div className="section-line">
      <h2><Trophy className="gold"/>{l('玩家排行','Top players','玩家排行')}</h2>
      <button className="more" onClick={() => go('leaderboard')}>{l('完整榜单','All ranks','完整榜單')}<ChevronRight/></button>
    </div>
    {players.slice(0,5).map((player,i) =>
      <button className="rank-line" key={player.id} onClick={() => go('player',player.id)}>
        <span className={'place place-' + (i+1)}>{i+1}</span>
        <Portrait name={player.name} avatar={player.avatar} size={33}/>
        <strong>{player.name}</strong><small>{player.score.toLocaleString()}</small>
      </button>)}
  </Panel>;
}

export function FeaturedEvent() {
  const { go, events,l, language } = useHub();
  const event = events.find(e => e.status === 'upcoming' && Date.parse(e.startDate) > Date.now());
  if (!event) return <Panel className="new-activity">
    <h2><CalendarDays/>{l('社区活动','Community events','社群活動')}</h2>
    <button className="btn soft" onClick={() => go('events')}>{l('发起一场活动','Host a game night','發起活動')}<ArrowRight size={16}/></button>
  </Panel>;
  const date = new Intl.DateTimeFormat(language,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(event.startDate));
  return <button className="event-highlight" onClick={() => go('events', event.id)}>
    <Sprite sheet="stories" index={3}/>
    <span className="tourney-tag"><CalendarDays size={15}/>{l('近期活动','Upcoming','近期活動')}</span>
    <strong>{event.title}</strong><small>{date}</small>
    <span className="tourney-action">{l('查看详情','Details','查看詳情')}<ArrowRight size={14}/></span>
  </button>;
}

export function Rail() {
  return <aside className="rail">
    <FriendsSidebar />
    <FeaturedEvent />
    <RankingCard />
  </aside>;
}
