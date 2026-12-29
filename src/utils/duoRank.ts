import type { Language } from '../contexts/LanguageContext';
import type { Options } from '../hooks/useDuo';
import ranks from './ranks.json';

const scales:Record<string,string[]>=ranks.games;
const labels:Record<string,string[]>=ranks.labels;
export const rankScale=(game:string)=>Object.hasOwn(scales,game)?scales[game]:[];
export const rankedGame=(game:string,mode:string)=>mode==='competitive'&&rankScale(game).length>0;
export function rankName(game:string,code:string,language:Language){
  if(!rankScale(game).includes(code))return '';
  const row=labels[code];
  return row[language==='en'?1:language==='zh-TW'?2:0]||row[0];
}

export function clearFilters(options:Options):Options {
  return {...options,rules:{},skill:0,style:'any',language:'any',sameMic:false,sameRank:false};
}

// Keep the independent board skill filter out of a normal one-tap search.
// Build the request from a whitelist. Never pass a profile map or draft.
export function searchOptions(value:Options,rank:string|undefined,board=false):Options {
  const {game,mode,mic,region,sameMic,style,language}=value;
  const rules={...value.rules};
  delete rules.rank;
  const ranked=rankedGame(game,mode);
  return {game,mode,mic,region,sameMic,style,language,rules,skill:board?value.skill:0,
    ...(value.extraGames?.length&&{extraGames:value.extraGames}),
    ...(ranked&&{rank,sameRank:!!value.sameRank})};
}
