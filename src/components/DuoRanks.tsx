import {useState} from 'react';
import {ChevronDown,LockKeyhole,Trophy} from 'lucide-react';
import {useTeam} from '../contexts/DuoContext';
import {useHub} from '../contexts/HubContext';
import {rankName,rankScale} from '../utils/duoRank';
import {gameTitle} from '../utils/games';
import {useOrderedGames} from './GameCatalog';
import {GameIcon} from './ui/portrait';
import '../styles/duo-ranks.css';

type RankProps={game:string;fallback?:string;profile?:boolean};

export function RankPicker({game,fallback,profile=false,onSaved}:RankProps&{onSaved?:(code:string)=>void}){
  const {l,language,user}=useHub();
  const {ranks,changeRank}=useTeam();
  const current=profile?ranks.saved[game]||'':ranks.value(game,fallback);
  const title=game==='cs2'?l('我的评分','My CS Rating','我的評分'):l('我的段位','My rank','我的段位');
  const optional=game==='cs2'?l('评分选填','CS Rating','評分選填'):l('段位选填','My rank','段位選填');
  const clear=game==='cs2'?l('清除已保存的评分','Remove saved rating','清除已儲存的評分'):
    l('清除已保存的段位','Remove saved rank','清除已儲存的段位');
  const name=rankName(game,current,language);
  const label=game==='cs2'&&!profile?name.replaceAll(',',''):name;
  return <label className={'rank-picker'+(current?' filled':'')+(label.length>9?' long':'')} title={title+' · '+(name||optional)}>
    <Trophy size={17}/><span>{!ranks.loaded?l('读取中…','Loading…','讀取中…'):label||optional}</span><ChevronDown size={14}/>
    <select value={current} aria-label={title} disabled={!ranks.loaded||!!ranks.writing}
      onChange={async e=>{
        const code=e.target.value;
        if(await changeRank(game,code))onSaved?.(code);
      }}>
      <option value="">{user&&ranks.saved[game]?clear:l('暂不填写','Leave blank','暫不填寫')}</option>
      {rankScale(game).map(code=><option key={code} value={code}>{rankName(game,code,language)}</option>)}
    </select>
  </label>;
}

export function RankHint({game,fallback,profile=false,strict=false}:RankProps&{strict?:boolean}){
  const {ranks,changeRank}=useTeam();
  const {l,user}=useHub();
  const rank=ranks.value(game,fallback);
  if(ranks.writing===game)return <small className="rank-hint" role="status">{l('正在保存…','Saving…','儲存中…')}</small>;
  if(ranks.saveError===game)return <small role="alert" className="rank-hint warning">
    {l('保存失败，已保留原设置。请重新选择。','Save failed. Your previous choice is intact. Please select again.','儲存失敗，已保留原設定。請重新選擇。')}
  </small>;
  if(ranks.failed)return <small role="alert" className="rank-hint warning">
    {l('未能同步游戏资料','Could not sync ranks','未能同步遊戲資料')}
    <button type="button" onClick={()=>void ranks.load()}>{l('重试','Retry','重試')}</button>
  </small>;
  if(!ranks.loaded)return null;
  if(strict&&!rank)return <small role="status" className="rank-hint warning">
    {l('请先填写段位，或取消「仅同段位」。','Select a rank or turn off Same rank only.','請先填寫段位，或取消「僅同段位」。')}
  </small>;
  if(profile)return null;
  if(user&&rank&&rank!==ranks.saved[game])return <small className="rank-hint">
    {l('本次使用临时段位','Using a temporary rank','本次使用臨時段位')}
    <button type="button" disabled={!!ranks.writing} onClick={()=>void changeRank(game,rank)}>{l('保存到游戏资料','Save to profile','存到遊戲資料')}</button>
  </small>;
  if(game==='cs2')return <small className="rank-hint">
    {user?l('评分仅自己可见，修改后自动保存','Optional rating · Private · Saves automatically','評分僅自己可見，修改後自動儲存'):
      l('评分选填，登录后可保存','Rating is optional. Sign in to save.','評分選填，登入後可儲存')}
  </small>;
  return <small className="rank-hint">
    {user?l('段位仅自己可见，修改后自动保存','Optional rank · Private · Saves automatically','段位僅自己可見，修改後自動儲存'):
      l('段位选填，登录后可保存','Rank is optional. Sign in to save.','段位選填，登入後可儲存')}
  </small>;
}

export function GameRankProfile(){
  const {user,l,language}=useHub();
  const {selection,ranks,active}=useTeam();
  const choices=useOrderedGames().filter(g=>rankScale(g.id).length);
  const saved=choices.filter(g=>ranks.saved[g.id]);
  const [picked,setPicked]=useState('');
  const game=choices.find(g=>g.id===(picked||selection.game))||saved[0]||choices[0];
  if(!user||!game)return null;
  return <section className="pane rank-profile" aria-labelledby="rank-heading">
    <h2 id="rank-heading"><Trophy size={19}/>{l('游戏资料','Game profile','遊戲資料')}
      <small><LockKeyhole size={13}/>{l('仅自己可见','Private','僅自己可見')}</small>
    </h2>
    <p>{l('按游戏填写段位，排位时优先匹配水平相近的队友。选填，修改后自动保存。','Add a rank per game to prioritize nearby ranks in competitive duos. Optional, saved automatically.','按遊戲填寫段位，排位時優先配對程度相近的隊友。選填，修改後自動儲存。')}</p>
    <div className="profile-fields">
      <label className="rank-picker"><GameIcon game={game}/><span>{gameTitle(game,language)}</span><ChevronDown size={14}/>
        <select aria-label={l('资料游戏','Profile game','資料遊戲')} value={game.id} disabled={!!ranks.writing}
          onChange={e=>setPicked(e.target.value)}>
          {choices.map(g=><option key={g.id} value={g.id}>{gameTitle(g,language)}</option>)}
        </select>
      </label>
      <RankPicker game={game.id} profile onSaved={()=>setPicked(game.id)}/>
    </div>
    <RankHint game={game.id} profile/>
    {active&&<small className="rank-hint">{l('修改从下一次匹配生效。','Changes apply to the next search.','修改從下次配對生效。')}</small>}
    {!!saved.length&&<div className="saved-ranks">
      {saved.map(g=><button key={g.id} type="button" aria-pressed={g.id===game.id} disabled={!!ranks.writing} onClick={()=>setPicked(g.id)}>
        <GameIcon game={g}/>{gameTitle(g,language)}<b>{rankName(g.id,ranks.saved[g.id],language)}</b>
      </button>)}
    </div>}
  </section>;
}
