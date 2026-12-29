import {useLanguage,type Language} from '../contexts/LanguageContext';
import fieldsData from '../utils/fields.json';
import {gameFor} from '../utils/games';
import '../styles/catalog.css';
export type Rules=Record<string,string>;
const fields:Record<string,{label:string[];options:Record<string,string[]>}>=fieldsData;
const local=(items:string[],language:Language)=>items[language==='zh-CN'?0:language==='en'?1:2]||items[0];
const laneNames:Record<string,string[]>={top:['对抗路','Clash lane','對抗路'],carry:['发育路','Farm lane','發育路']};
function labelOf(game:string,key:string,code:string,language:Language){
  const label=(key==='lane'&&game==='honor'&&laneNames[code])||fields[key]?.options?.[code];
  return Array.isArray(label)?local(label,language):'';
}
export function ruleNames(rules:Rules|undefined,language:Language,game='') {
  return Object.entries(rules||{}).map(([key,code])=>labelOf(game,key,code,language)).filter(Boolean);
}
export function RuleText({game,rules}:{game:string;rules?:Rules}){
  const labels=ruleNames(rules,useLanguage().language,game);
  return labels.length?<span className="game-rule-text">{labels.join(' · ')}</span>:null;
}
export function RuleFields({game,rules={},change,inline=false,team=false,omitRank=false}:{game:string;rules?:Rules;
  change:(rules:Rules)=>void;inline?:boolean;team?:boolean;omitRank?:boolean}){
  const {language,l}=useLanguage();
  const g=gameFor(game);
  if(!g)return null;
  const updates=(key:string,value:string)=>{
    const result={...rules};
    if(value)result[key]=value;else delete result[key];
    if(key==='edition'&&value==='java')result.platform='pc';
    if(key==='operation'&&value!=='extraction')delete result.map;
    if(key==='platform'&&value!=='pc'&&result.edition==='java')delete result.edition;
    change(result);
  };
  const rows=[...(g.platform.length>1?['platform']:[]),...g.rules].filter(k=>
    (!omitRank||k!=='rank')&&(k!=='map'||rules.operation==='extraction')&&!(team&&(k==='lane'||k==='naraka')));
  const summary=ruleNames(rules,language,game);
  const options=<div className="game-rules">
    {rows.map(key=>{
      const {label,options}=fields[key];
      const title=key==='lane'&&game==='honor'?l('我的分路','My lane','我的分路'):local(label,language);
      return <label key={key}>{title}
        <select className="field" aria-label={title} value={rules[key]||''} onChange={e=>updates(key,e.target.value)}>
          <option value="">{l('不限','Any','不限')}</option>
          {(key==='platform'?g.platform:Object.keys(options)).map(code=>
            <option key={code} value={code} disabled={code==='java'&&!!rules.platform&&rules.platform!=='pc'}>
              {labelOf(game,key,code,language)}
            </option>)}
        </select>
      </label>;
    })}
  </div>;
  if(!rows.length)return null;
  if(inline)return options;
  return <details className="game-criteria" key={game}>
    <summary>{l('专属条件','Game options','專屬條件')} <b>{summary.join(' · ')||rows.map(key=>local(fields[key].label,language)).join(' / ')}</b></summary>
    {options}
    <small>{l('选定条件不会放宽。不限制该项的玩家也能匹配。','Fixed choices never relax. Players without a preference can match.','選定條件不會放寬。未指定條件的玩家也能配對。')}
    {rows.includes('lane')&&l('已选分路会避开相同位置。',' Selected lanes must differ.','已選分路會避開相同位置。')}</small>
  </details>;
}
