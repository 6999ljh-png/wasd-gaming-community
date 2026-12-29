import {useEffect,useState} from 'react';
import {ChevronRight,RefreshCw} from 'lucide-react';
import {useTeam} from '../contexts/DuoContext';
import {useHub,type PostPage} from '../contexts/HubContext';
import type {Options,WaitState} from '../hooks/useDuo';
import {gameFor,gameTitle,timeAgo} from '../utils/games';
import {useDuoLabels} from './MatchOptions';
import {Sheet,Spinner} from './Surface';
import {GameIcon} from './ui/portrait';

type Card={game:string;title:string;info:string;page:'post'|'lobby'|'squads'|'home';id:string};
type Team={game:string;id:string;capacity:number;members:number;requireMic:number;region:Options['region']};

export function MatchSuggestions({options}:{options:WaitState}){
  const {l,api,user,go,language,notify,errorText}=useHub();
  const {duo,evening:{data,failed},setTarget,prepareGame}=useTeam();
  const {names}=useDuoLabels();
  const [cards,set]=useState<Card[]>();
  const [error,warn]=useState(false);
  const [revision,reload]=useState(0);
  const [next,preview]=useState<Card>();
  const {game,mode,region,mic,sameMic}=options;
  const key=[game,...options.extraGames||[]].join(',');
  useEffect(()=>{
    let live=true,running=false;
    const titles=key.split(',');
    const requests=new URLSearchParams({mode});
    const games=new URLSearchParams({category:'team',limit:'24'});
    if(titles.length===1)requests.set('game',game);
    if(titles.length<=10)titles.forEach(g=>games.append('game',g));
    const board=new URLSearchParams(requests);
    if(region!=='any')board.set('region',region);
    if(sameMic)board.set('mic',mic?'on':'off');
    const applicable=(id:string)=>titles.includes(id);
    const order=(a:{game:string},b:{game:string})=>titles.indexOf(a.game)-titles.indexOf(b.game);
    async function load(){
      if(!live||document.hidden||running)return;
      running=true;
      // A dense lobby is bounded. Never poll once for each selected game.
      const [duos,teams,open,recent]=await Promise.allSettled([
        api<{listings:(Options&{id:string})[]}>('/match/board?'+board),
        api<{rooms:Team[]}>('/squads?'+requests),
        api<PostPage>('/posts?'+games+'&recruiting=1'),
        api<PostPage>('/posts?'+games+'&period=1')
      ]);
      running=false;
      if(!live)return;
      const rows:Card[]=[];
      const listing=duos.status==='fulfilled'&&duos.value.listings.filter(d=>applicable(d.game)&&(!d.sameMic||d.mic===mic)).sort(order)[0];
      if(listing)rows.push({game:listing.game,page:'lobby',id:listing.id,
        title:l('匿名双排招募','Duo listing','匿名雙排招募'),info:names[listing.region]+' · '+(listing.mic?l('开麦','Voice on','開麥'):l('不开麦','No voice','不開麥'))});
      const room=teams.status==='fulfilled'&&teams.value.rooms.filter(r=>applicable(r.game)&&(!r.requireMic||mic)&&
        (region==='any'||r.region==='any'||r.region===region)&&r.members<r.capacity).sort(order)[0];
      if(room)rows.push({game:room.game,page:'squads',id:room.id,title:l('小队有空位','Open squad','小隊有空位'),
        info:names[room.region]+' · '+room.members+'/'+room.capacity});
      const active=open.status==='fulfilled'?open.value.posts.filter(p=>p.userId!==user?.id&&applicable(gameFor(p.gameName)?.id||'')):[];
      const future=active.find(p=>p.rally?.active&&p.rally.eligible&&!p.rally.launched&&p.rally.members<p.rally.capacity);
      const recruiting=active.find(p=>p!==future&&(p.recruitment||p.rally?.launched));
      const post=recent.status==='fulfilled'&&recent.value.posts.find(p=>p.userId!==user?.id&&applicable(gameFor(p.gameName)?.id||'')&&
        !p.planned&&!p.rally&&!p.recruitment);
      for(const p of [future,recruiting,post]){
        if(!p)continue;
        const info=p===future&&p.rally?l('可预约','Book','可預約')+' · '+new Date(p.rally.starts).toLocaleString(language,{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):
          p===post?l('找搭子帖','Team post','找隊友貼文')+' · '+timeAgo(p.createdAt,language):l('正在招人','Recruiting','招募中');
        rows.push({title:p.title||l('找搭子','Team up','找隊友'),page:'post',game:gameFor(p.gameName)!.id,id:p.id,info});
      }
      warn([duos,teams,open,recent].some(r=>r.status==='rejected'));
      set(rows);
    }
    void load();
    const timer=window.setInterval(load,30000);
    document.addEventListener('visibilitychange',load);
    return ()=>{live=false;clearInterval(timer);document.removeEventListener('visibilitychange',load);};
  },[api,key,game,mode,region,mic,sameMic,user?.id,language,revision]);
  const suggestions=cards?[...cards]:[];
  if(cards&&!failed&&data){
    for(const row of data.waiting.filter(x=>!key.split(',').includes(x.game)&&gameFor(x.game)).slice(0,2)){
      suggestions.push({page:'home',game:row.game,id:row.game,title:gameTitle(gameFor(row.game)!,language),
        info:row.n+l(' 人在等 · 换游戏',' waiting · Change game',' 人在等 · 換遊戲')});
    }
  }
  async function transfer(){
    if(!next||duo.pending)return;
    if(!await duo.changeSearch('handoff')){preview(undefined);notify(errorText);return;}
    const {page,id,game}=next;
    if(page==='home')prepareGame(game);
    else if(page==='lobby'||page==='squads'){setTarget({page,id,game});go(page,game);}
  }
  return <section className="nearby">
    <div><strong>{l('其他组队机会','More ways to team up','其他組隊機會')}</strong>
      <button type="button" onClick={()=>reload(n=>n+1)} aria-label={l('刷新机会','Refresh options','重新整理機會')}><RefreshCw size={14}/></button>
    </div>
    {!cards?<Spinner/>:!suggestions.length&&!error?
      <p>{l('暂时没有新招募。可以发帖找人，或预约晚间场。','No open groups yet. Try a team post or book an evening slot.','暫時沒有新招募。可發文找人，或預約晚間場。')}</p>:
      suggestions.map(card=><button type="button" className="opportunity" key={card.page+card.id}
        onClick={()=>card.page==='post'?go('post',card.id):preview(card)}>
        <GameIcon game={gameFor(card.game)!}/>
        <span><b>{card.title}</b><small>{card.page!=='home'&&gameTitle(gameFor(card.game)!,language)+' · '}{card.info}</small></span>
        <ChevronRight size={15}/>
      </button>)}
    {error&&<p role="alert">{l('部分推荐暂时不可用，点击刷新重试。','Some options could not load. Refresh to retry.','部分推薦暫時無法載入，請重新整理。')}</p>}
    {next&&<Sheet title={next.title} onClose={()=>{if(!duo.pending)preview(undefined);}} className="handoff-sheet">
      <div className="stack">
        <p>{next.page==='home'?l('切换游戏会结束当前排队，你可以重新确认偏好后再开始。','Switching ends this search. Review settings before starting again.','切換遊戲會結束目前排隊，請確認偏好後再開始。'):
          l('前往这支队伍会结束当前排队。到达后可以查看最新条件，再决定是否加入。','This ends your search. Review the latest conditions before deciding to join.','前往這支隊伍會結束目前排隊。請查看最新條件後再決定是否加入。')}</p>
        <button type="button" className="btn solid" disabled={!!duo.pending} onClick={transfer}>{duo.pending?<Spinner/>:next.page==='home'?
          l('结束排队并换游戏','End search and switch','結束排隊並換遊戲'):l('结束排队并查看','End search and view','結束排隊並查看')}</button>
        <button type="button" className="btn soft" disabled={!!duo.pending} onClick={()=>preview(undefined)}>{l('继续等待','Keep waiting','繼續等待')}</button>
      </div>
    </Sheet>}
  </section>;
}
