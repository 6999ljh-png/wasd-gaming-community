import { useState } from 'react';
import type { Game } from '../../utils/games';

export function Portrait({ name, avatar, size = 40, online }: {
  name?: string; avatar?: string; size?: number; online?: boolean;
}) {
  const [broken, setBroken] = useState('');
  const preset = avatar?.match(/^wasd:([0-8])$/)?.[1];
  const canLoad = avatar && avatar !== broken && /^(https:\/\/|\/media\/)/.test(avatar);
  return <span className="portrait" style={{width:size,height:size,fontSize:size*0.42}} aria-hidden="true">
    {preset ? <Sprite sheet="players" index={Number(preset)} />
      : canLoad ? <img alt="" src={avatar} onError={() => setBroken(avatar)} referrerPolicy="no-referrer" />
      : <b>{Array.from(name || '?')[0]}</b>}
    {online !== undefined && <i className={online ? 'online' : ''} />}
  </span>;
}

export function GameIcon({ game }: { game: Game }) {
  return <span className="art game-icon" data-game={game.id} aria-hidden="true">
    <img src={game.icon} alt="" draggable={false} />
  </span>;
}

export function Sprite({ sheet, index }: { sheet:'players'|'stories'; index:number }) {
  const columns = sheet === 'stories' ? 2 : 3;
  const step = 100 / (columns-1);
  return <span aria-hidden="true" className={'art art-' + sheet} style={{
    backgroundPosition: (index % columns)*step + '% ' + Math.floor(index/columns)*step + '%',
  }} />;
}
