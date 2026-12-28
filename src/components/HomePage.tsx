import { useEffect, useRef } from 'react';
import { ArrowRight, CalendarDays, ChevronRight, Flame, Gamepad2, Trophy, UsersRound, Zap } from 'lucide-react';
import { useHub } from '../contexts/HubContext';
import { useLanguage } from '../contexts/LanguageContext';
import {useOrderedGames} from './GameCatalog';
import { gameTitle } from '../utils/games';
import { GameIcon, Portrait, Sprite } from './ui/portrait';
import { FriendsSidebar } from './FriendsSidebar';
import { Panel } from './Surface';
import { PostFeed } from './PostFeed';

export function GameStrip() {
  const games=useOrderedGames();
  const { go,language,l } = useHub();
  const sectionRef=useRef<HTMLElement>(null);
  const stripRef=useRef<HTMLDivElement>(null);

  useEffect(()=>{
    const section=sectionRef.current, strip=stripRef.current;
    if (!section || !strip) return;
    const scrollGames=(event:WheelEvent)=>{
      if (!event.cancelable || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const {deltaMode,deltaY,deltaX}=event;
      if (Math.abs(deltaY)<=Math.abs(deltaX)) return;
      const end=strip.scrollWidth-strip.clientWidth;
      // Layout rounds scrollWidth to whole pixels, but scrollLeft may be fractional.
      const remaining=deltaY>0 ? end-strip.scrollLeft : strip.scrollLeft;
      if (end<=1 || remaining<=1) return;

      const unit=deltaMode===WheelEvent.DOM_DELTA_PAGE ? strip.clientWidth :
        deltaMode===WheelEvent.DOM_DELTA_LINE ? 32 : 1;
      event.preventDefault();
      strip.scrollLeft+=deltaY*unit;
    };
    // React delegates wheel events passively. Only this section needs to cancel page scrolling.
    section.addEventListener('wheel',scrollGames,{passive:false});
    return ()=>section.removeEventListener('wheel',scrollGames);
  },[]);

  return <section className="game-section" ref={sectionRef}>
    <div className="section-line">
      <h2><Gamepad2/>{l('游戏分区','Game hubs','遊戲分區')}</h2>
      <button className="more" onClick={() => go('games')}>{l('全部游戏','All games','所有遊戲')} · {games.length}<ChevronRight/></button>
    </div>
    <div className="game-strip" ref={stripRef}>{games.map(game =>
      <button className="hub-tile" key={game.id} onClick={() => go('game',game.id)}>
        <span><GameIcon game={game}/></span>
        <strong>{gameTitle(game,language)}</strong>
      </button>)}
    </div>
  </section>;
}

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

export function HomePage() {
  const { open,go,language,l } = useHub();
  const { t } = useLanguage();
  return <div className="with-rail">
    <div className="main-column">
      <section className="lobby-art">
        <div className="hero-copy">
          <div className="eyebrow"><i/>WASD DUO</div>
          <h1>{language === 'en' ? <>Find your <em>duo.</em></> : <>{l('今晚，','','今晚，')}<em>{l('一起开黑','', '一起組隊')}</em>？</>}</h1>
          <p>{l('选好游戏，找个合拍的队友。','Pick your game and mode to meet a teammate.','選好遊戲，找個合拍的隊友。')}</p>
          <div className="hero-actions">
            <button className="btn solid" onClick={() => open('match')}><Zap size={18} fill="currentColor"/>{t('match.start')}</button>
            <button className="btn glass" onClick={() => go('lobby')}><UsersRound size={18}/>{l('组队大厅','Find a group','組隊大廳')}</button>
          </div>
        </div>
      </section>
      <GameStrip />
      <section className="mobile-shortcuts">
        <button onClick={() => go('events')}><CalendarDays/>{l('社区活动','Events','社群活動')}<ChevronRight/></button>
        <button onClick={() => go('leaderboard')}><Trophy/>{t('nav.leaderboard')}<ChevronRight/></button>
      </section>
      <section>
        <div className="section-line feed-heading"><h2><Flame className="coral"/>{l('社区动态','Community feed','社群動態')}</h2>
          <button className="more" onClick={() => go('forum')}>{l('进入社区','All posts','進入社群')}<ChevronRight/></button>
        </div>
        <PostFeed />
      </section>
    </div>
    <Rail />
  </div>;
}
