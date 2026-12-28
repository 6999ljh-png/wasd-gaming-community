import { useEffect, useState, type FormEvent } from 'react';
import { BookOpen, Check, ChevronRight, Gamepad2, UsersRound, Library, Plus, Search, SquarePen, Trash2, Zap } from 'lucide-react';
import { useHub, type LibraryItem } from '../contexts/HubContext';
import { games, gameFor, gameTitle, gameMatches } from '../utils/games';
import { GameIcon } from './ui/portrait';
import { Back, Blank, Panel, Spinner } from './Surface';
import { PostFeed } from './PostFeed';
import { Rail } from './HomePage';

export function GamePicker({ game, onChange, optional = false }: {
  game:string; onChange: (value:string) => void; optional?:boolean;
}) {
  const { l, language } = useHub();
  return <label>{l('游戏','Game','遊戲')}
    <select className="field" value={game} onChange={e => onChange(e.target.value)}>
      {optional && <option value="">{l('综合讨论','General','綜合討論')}</option>}
      {games.map(g => <option key={g.id} value={g.id}>{gameTitle(g,language)}</option>)}
    </select>
  </label>;
}

export function GamesPage() {
  const { go, api, front, language, l, member, library } = useHub();
  const [counts,setCounts]=useState<{game:string;n:number}[]>([]);
  useEffect(()=>{
    let active=true;
    void api<{counts:typeof counts}>('/forum/counts').then(r=>{if(active)setCounts(r.counts);}).catch(()=>{});
    return ()=>{active=false;};
  },[api,front]);
  const [search,setSearch] = useState('');
  const found = games.filter(g => gameMatches(g,search));
  return <div className="main-column">
    <div className="page-title">
      <h1>{l('游戏分区','Game hubs','遊戲分區')}</h1>
      <button className="btn soft" onClick={() => member(() => go('library'))}>
        <Library size={16}/>{l('我的游戏库','My games','我的遊戲庫')}</button>
    </div>
    <label className="search-input"><Search size={18}/><input type="search" value={search}
      onChange={e => setSearch(e.target.value)} placeholder={l('搜索游戏名称或类型','Search name or genre','搜尋遊戲名稱或類型')}/></label>
    <div className="catalog">{found.map(g =>
      <button key={g.id} className="pane game-card" onClick={() => go('game',g.id)}>
        <span className="cover"><GameIcon game={g}/>
          {library.some(item => gameFor(item.gameId)?.id === g.id) && <span className="saved-flag"><Check size={16}/></span>}
        </span>
        <strong>{gameTitle(g,language)}</strong>
        <span>{g.genre} · {counts.filter(row=>gameFor(row.game)?.id===g.id).reduce((n,r)=>n+r.n,0)} {l('篇帖子','posts','篇貼文')}<ChevronRight size={16}/></span>
      </button>)}
    </div>
    {!found.length && <Blank>{l('没有找到相关游戏。','No matching games.','找不到相關遊戲。')}</Blank>}
  </div>;
}

export function GamePage() {
  const { id, go, library, setGame, open, language, l, busy } = useHub();
  const game = gameFor(id);
  if (!game) return <Blank action={<Back fallback={() => go('games')}/>}>{l('分区不存在。','Game not found.','分區不存在。')}</Blank>;
  const scope=new URLSearchParams();
  const aliases=['csgo','cs:go','overwatch','守望先锋','瓦罗兰特','瓦洛兰特'].filter(x=>gameFor(x)?.id===game.id);
  for(const name of new Set([game.title,game.id,game.en,game.tw,...aliases]))scope.append('game',name);
  const saved = library.find(item => gameFor(item.gameId)?.id === game.id);
  return <div className="with-rail">
    <div className="main-column">
      <div className="board-game-links">
        <button className="back-link" onClick={() => go('games')}><Gamepad2 size={17}/>{l('全部游戏','All games','所有遊戲')}<ChevronRight size={14}/></button>
        <button className="text-link" onClick={()=>go('lobby',game.id)}><UsersRound size={16}/>{l('组队大厅','Duo lobby','組隊大廳')}</button>
      </div>
      <Panel className="game-hero">
        <span className="cover"><GameIcon game={game}/></span>
        <div><small>{game.genre}</small><h1>{gameTitle(game,language)}</h1>
          <div className="game-actions">
            <button className="btn solid" onClick={() => open('match',game.id)}><Zap size={16} fill="currentColor"/>{l('匹配队友','Find a duo','配對隊友')}</button>
            <button className="btn soft" disabled={busy.includes('game-' + game.id)}
              onClick={() => saved ? go('library') : setGame(game.id,game.title,'playing')}>
              {saved ? <Check size={15}/> : <Plus size={16}/>}
              {saved ? l('已在游戏库','In library','已在遊戲庫') : l('加入游戏库','Add to library','加入遊戲庫')}
            </button>
          </div>
        </div>
      </Panel>
      <div>
        <div className="section-line"><h2><BookOpen/>{l('分区帖子','Posts','分區貼文')}</h2>
          <button className="more" onClick={() => open('submit',game.id)}><SquarePen/>{l('在这里发帖','New post','在這裡發文')}</button></div>
        <PostFeed key={game.id} scope={scope.toString()} />
      </div>
    </div>
    <Rail/>
  </div>;
}

function LibraryRow({ item }: {item: LibraryItem}) {
  const { go, setGame, l, language, busy } = useHub();
  const [hours,setHours] = useState(String(item.playTime));
  const [status,setStatus] = useState(item.status);
  const game = gameFor(item.gameId) ?? gameFor(item.gameName);
  const name = game ? gameTitle(game,language) : item.gameName;
  const saving = busy.includes('game-' + item.gameId);
  function save(e:FormEvent) {
    e.preventDefault();
    setGame(item.gameId,item.gameName,status,Number(hours));
  }
  return <form className="pane library-row" onSubmit={save}>
    <button className="library-game" type="button" disabled={!game} onClick={() => game && go('game',game.id)}>
      {game && <span className="cover"><GameIcon game={game}/></span>}
      <strong>{name}</strong>
    </button>
    <label>{l('状态','Status','狀態')}
      <select className="field" value={status} onChange={e => setStatus(e.target.value)} disabled={saving}>
        <option value="playing">{l('在玩','Playing','在玩')}</option>
        <option value="completed">{l('已通关','Completed','已破關')}</option>
        <option value="wishlist">{l('想玩','Wishlist','想玩')}</option>
        <option value="dropped">{l('已搁置','On hold','已暫停')}</option>
      </select>
    </label>
    <label>{l('时长（小时）','Hours','時數（小時）')}
      <input className="field" type="number" min="0" max="999999" step="0.1" required
        value={hours} onChange={e => setHours(e.target.value)} disabled={saving}/></label>
    <div className="library-tools">
      <button className="btn soft" disabled={saving || (Number(hours) === item.playTime && status === item.status)}>{l('保存','Save','儲存')}</button>
      <button type="button" className="tool danger-text" disabled={saving} aria-label={l('移除 ','Remove ','移除 ') + name}
        onClick={() => setGame(item.gameId,item.gameName)}><Trash2 size={17}/></button>
    </div>
  </form>;
}

export function LibraryPage() {
  const { go, library, l, loading } = useHub();
  return <div className="main-column narrow-page">
    <div className="page-title">
      <h1>{l('我的游戏库','My games','我的遊戲庫')}</h1>
      <button className="btn solid" onClick={() => go('games')}><Plus size={16}/>{l('添加游戏','Add a game','加入遊戲')}</button>
    </div>
    {loading ? <Spinner/> : !library.length ? <Blank>{l('从游戏分区添加第一款游戏吧。','Add a game to start your library.','從分區加入第一款遊戲吧。')}</Blank>
      : <div className="feed">{library.map(item => <LibraryRow item={item} key={item.gameId}/>)}</div>}
  </div>;
}
