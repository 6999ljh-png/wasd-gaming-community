import {RuleFields,RuleText} from './GameRules';
import {Languages,Gamepad2,ChevronDown,Globe2,ChartNoAxesColumn,Mic,MicOff} from 'lucide-react';
import {useLanguage} from '../contexts/LanguageContext';
import {useTeam} from '../contexts/DuoContext';
import {rankedGame,rankName} from '../utils/duoRank';
import type {Options,Room} from '../hooks/useDuo';

import { styles,languages,regions, type Region } from '../utils/duoPrefs';

export function useDuoLabels(){
  const {l}=useLanguage();
  const skills=[l('不限','Any'),l('新手','Beginner','新手'),l('进阶','Intermediate','進階'),
    l('熟练','Experienced','熟練'),l('高手','Expert','高手')];
  const names:Record<Region,string>={any:l('不限','Any'),cn:l('国服','China','國服'),asia:l('亚服','Asia','亞服'),
    na:l('美服','Americas','美服'),eu:l('欧服','Europe','歐服'),oce:l('大洋洲','Oceania')};
  const focus={any:l('不限','Any'),relaxed:l('轻松玩','Relaxed','輕鬆玩'),focus:l('认真打','Focused','認真打'),
    learn:l('想学技巧','Learning','想學技巧'),guide:l('愿意带人','Teaching','願意帶人')};
  const speech={any:l('不限','Any'),zh:'中文',en:'English',ja:'日本語',ko:'한국어'};
  return {l,skills,names,focus,speech};
}

export function MatchOptions({value,onChange,advanced=false,board=false}:{value:Options;onChange:(changes:Partial<Options>)=>void;advanced?:boolean;board?:boolean}){
  const {l,skills,names,focus,speech}=useDuoLabels();
  const {ranks}=useTeam();
  const ranked=rankedGame(value.game,value.mode);
  const grade=ranked&&ranks.value(value.game,value.legacyRank);
  const choices=<div className={board?'duo-choices':'duo-choices single'}>
      <label><span><Globe2 size={15}/>{l('游戏区服','Server','遊戲區服')}</span>
        <select value={value.region} aria-label={l('游戏区服','Server','遊戲區服')} onChange={e=>onChange({region:e.target.value as Region})}>
          {regions.map(k=><option key={k} value={k}>{names[k]}</option>)}
        </select><ChevronDown size={15}/>
      </label>
      {board&&<label><span><ChartNoAxesColumn size={15}/>{l('我的熟练度','My skill','我的熟練度')}</span>
        <select value={value.skill} aria-label={l('我的熟练度','My skill','我的熟練度')} onChange={e=>onChange({skill:+e.target.value})}>
          {skills.map((s,i)=><option key={s} value={i}>{s}</option>)}
        </select><ChevronDown size={15}/>
      </label>}
    </div>;
  return <div className="duo-preferences">
    {advanced&&choices}
    <label className="voice-check">
      <input type="checkbox" checked={value.sameMic} onChange={e=>onChange({sameMic:e.target.checked})}/>
      {value.mic?l('只匹配能开麦的队友','Only match with voice chat','只配對能開麥的隊友'):
        l('只匹配不开麦的队友','Only match without voice chat','只配對不開麥的隊友')}
    </label>
    {ranked&&<label className="voice-check">
      <input type="checkbox" checked={!!value.sameRank} disabled={!grade&&!value.sameRank}
        onChange={e=>onChange({sameRank:e.target.checked})}/>
      {l('仅同段位','Same rank only','僅同段位')}
      <small>{!grade?l('请先填写段位','Add a rank first','請先填寫段位'):l('等待时也不放宽','Never widens','等候時也不放寬')}</small>
    </label>}
    {!advanced&&choices}
    <RuleFields omitRank game={value.game} rules={value.rules} change={rules=>onChange({rules})}/>
    <details className="duo-extra" open={advanced||undefined}>
      <summary>{l('玩法与语言偏好','Play style & language','玩法與語言偏好')}
        {[value.style&&value.style!=='any'&&focus[value.style],value.language&&value.language!=='any'&&speech[value.language]].filter(Boolean).map(v=><b key={String(v)}>{v}</b>)}
      </summary>
      <div className="duo-choices">
        <label><span><Gamepad2 size={15}/>{l('我的玩法','Play style','我的玩法')}</span>
          <select value={value.style||'any'} onChange={e=>onChange({style:e.target.value as Options['style']})}>
            {styles.map(k=><option key={k} value={k}>{focus[k]}</option>)}
          </select><ChevronDown size={15}/>
        </label>
        <label><span><Languages size={15}/>{l('交流语言','Language','交流語言')}</span>
          <select value={value.language||'any'} onChange={e=>onChange({language:e.target.value as Options['language']})}>
            {languages.map(k=><option key={k} value={k}>{speech[k]}</option>)}
          </select><ChevronDown size={15}/>
        </label>
      </div>
      <small>{l('优先同语言、相似玩法或带新组合，找不到时仍可匹配其他队友。','We favor a shared language, similar goals or mentor pairs. Other matches remain possible.','優先同語言、相似玩法或帶新組合，找不到時仍可配對其他隊友。')}</small>
    </details>
    {board&&value.skill>0&&<small>{l('优先同水平，等待时逐步放宽熟练度。','Similar skill first. The range widens over time.','優先配對同程度玩家，等候時逐步放寬。')}</small>}
  </div>;
}

export function SearchPreferences({value,elapsed}:{value:Options;elapsed:number}){
  const {l,skills,names,focus,speech}=useDuoLabels();
  const {language}=useLanguage();
  const details=[value.region==='any'?l('区服不限','All servers','不限區服'):names[value.region],
    value.rank&&rankName(value.game,value.rank,language),
    value.style&&value.style!=='any'&&focus[value.style],value.language&&value.language!=='any'&&speech[value.language],
    value.skill?skills[value.skill]:'',value.sameMic?(value.mic?l('只开麦','Voice only','限開麥'):l('不开麦','No voice','不開麥')):''].filter(Boolean);
  return <div className="duo-progress">
    <div>{details.join(' · ')}</div><RuleText game={value.game} rules={value.rules}/>
    {value.rank&&<small role="status">{value.sameRank?l('仅同段位','Same rank only','僅同段位'):
      elapsed<12?l('优先匹配同段位或相邻段位','Prioritizing your rank and adjacent ranks','優先配對同段位或相鄰段位'):
      elapsed<30?l('已扩大到相差两个段位','Including players up to two ranks away','已擴大到相差兩個段位'):
      l('已放开段位差','All rank gaps now eligible','已放開段位差')}</small>}
    {value.skill>0&&<small role="status">{elapsed<12?l('优先同水平队友','Prioritizing similar skill','優先配對同程度隊友'):
      elapsed<30?l('开始匹配相邻水平','Including nearby skill levels','開始配對相近程度'):
      l('已开放所有熟练度','All skill levels now eligible','已開放所有程度')}</small>}
  </div>;
}

export function PairDetails({room}:{room:Room}){
  const {l,skills,names,focus,speech}=useDuoLabels();
  const region=room.region==='any'?room.opponent.region:room.region;
  const sameMic=room.mic===room.opponent.mic;
  if(!region||!room.rules&&!room.opponent.rules&&region==='any'&&!room.opponent.skill&&!room.sameMic&&!room.opponent.style&&!room.opponent.language)return null;
  const Voice=room.opponent.mic?Mic:MicOff;
  const {lane:mine,...selfRules}=room.rules||{};
  const {lane:theirs,...peerRules}=room.opponent.rules||{};
  return <div className="pair-details">
    <RuleText game={room.game} rules={{...selfRules,...peerRules}}/>
    {mine&&<span>{l('我','Me','我')} · <RuleText game={room.game} rules={{lane:mine}}/></span>}
    {theirs&&<span>{l('队友','Peer','隊友')} · <RuleText game={room.game} rules={{lane:theirs}}/></span>}
    {region!=='any'&&<span><Globe2 size={14}/>{names[region]}</span>}
    {!!room.opponent.skill&&<span><ChartNoAxesColumn size={14}/>
      {room.skill===room.opponent.skill?l('水平相近','Similar skill','程度相近'):l('队友 · ','Peer · ','隊友 · ')+skills[room.opponent.skill]}</span>}
    {room.opponent.style&&<span><Gamepad2 size={14}/>{l('队友 · ','Peer · ','隊友 · ')+focus[room.opponent.style]}</span>}
    {room.opponent.language&&<span><Languages size={14}/>{speech[room.opponent.language]}</span>}
    {sameMic&&<span><Voice size={14}/>{room.mic?l('都可开麦','Both on mic','皆可開麥'):l('都不开麦','Both off mic','皆不開麥')}</span>}
  </div>;
}
