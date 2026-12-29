import type {Rules} from '../components/GameRules';
import type { Options } from '../hooks/useDuo';
import { games } from './games';
import fields from './fields.json';
import { rankScale } from './duoRank';

export const regions=['any','cn','asia','na','eu','oce'] as const;
export type Region=typeof regions[number];
export const styles=['any','relaxed','focus','learn','guide'] as const;
export const languages=['any','zh','en','ja','ko'] as const;
export type Preferences={rank?:string;sameRank?:boolean;legacyRank?:string;rules?:Rules;region:Region;skill:number;sameMic:boolean;style?:typeof styles[number];language?:typeof languages[number]};
export const sessionKey=(uid:string)=>'wasd-duo:'+uid;
export function storedTicket(uid:string) {
  try{return uid?sessionStorage.getItem(sessionKey(uid)):null;}
  catch{return null;}
}
export function storeTicket(uid:string,ticket:string|null) {
  try{
    if(ticket)sessionStorage.setItem(sessionKey(uid),ticket);
    else sessionStorage.removeItem(sessionKey(uid));
  }catch{ /* The authenticated updates endpoint can also restore a seat. */ }
}
const prefKey=(uid:string,game:string)=>'wasd-duo-pref:'+uid+':'+game;
// Persist only the caller's selection, never room data, a teammate or a public listing.
function preferences(game:string,saved?:Partial<Options>|null):Preferences & {mic:boolean} {
  const details=games.find(g=>g.id===game);
  const rules:Rules={};
  if(details){
    const allowed=details.platform.length>1?['platform',...details.rules]:details.rules;
    for(const k of allowed){
      const code=saved?.rules?.[k];
      const values=fields[k as keyof typeof fields]?.options;
      if(typeof code==='string'&&values&&Object.hasOwn(values,code)&&
        (k!=='platform'||details.platform.includes(code)))rules[k]=code;
    }
  }
  // Before private rank profiles, two games stored an explicit rank in
  // their fixed rules. Carry it into ranked play only, never a casual search.
  const former=rules.rank||saved?.legacyRank;
  const legacyRank=former&&rankScale(game).includes(former)?former:'';
  delete rules.rank;
  const skill=saved?.skill??0;
  return {rules,legacyRank,sameRank:saved?.sameRank===true||!!former&&saved?.sameRank===undefined,style:saved?.style&&styles.includes(saved.style)?saved.style:'any',
    language:saved?.language&&languages.includes(saved.language)?saved.language:'any',
    region:saved?.region&&regions.includes(saved.region)?saved.region:'any',
    skill:[1,2,3,4].includes(skill)?skill:0,sameMic:saved?.sameMic===true,mic:saved?.mic!==false};
}
export function readPrefs(uid:string,game:string):Preferences & {mic:boolean} {
  try{
    if(uid){
      const saved=localStorage.getItem(prefKey(uid,game));
      if(saved)return preferences(game,JSON.parse(saved));
      return preferences(game,{mic:localStorage.getItem('randomMatch_micPref')!=='false'});
    }
  }catch{ /* Private mode may disable persistent storage. */ }
  return preferences(game);
}
export function rememberPrefs(uid:string,{game,mode,region,skill,sameMic,mic,style,language,rules,sameRank,legacyRank}:Options){
  try{
    localStorage.setItem(prefKey(uid,game),JSON.stringify({rules,region,skill,sameMic,mic,style,language,sameRank,legacyRank}));
    localStorage.setItem('wasd-duo-last:'+uid,game);
    localStorage.setItem('wasd-duo-mode:'+uid,mode);
  }catch{ /* Storage is optional. */ }
}

// Changing a different game's profile must not switch the homepage game.
export function clearSavedRank(uid:string,game:string){
  try{
    const saved=readPrefs(uid,game);
    localStorage.setItem(prefKey(uid,game),JSON.stringify({...saved,legacyRank:'',sameRank:false}));
  }catch{ /* Storage may be disabled. */ }
}

export function setInviteMode(uid:string,mode:string|null) {
  try{localStorage.setItem('wasd-duo-mode:'+uid,mode==='competitive'?'competitive':'casual');}catch{}
}

export function lastSelection(uid:string):Options {
  let last:string|null='',mode:Options['mode']='casual';
  try {
    if(uid)last=localStorage.getItem('wasd-duo-last:'+uid)||localStorage.getItem('randomMatch_lastGame');
    const stored=localStorage.getItem('wasd-duo-mode:'+uid)||localStorage.getItem('randomMatch_lastMode');
    if(uid&&stored==='competitive')mode='competitive';
  } catch { /* Defaults also work in private browsing. */ }
  const game=games.find(g=>g.id===last)?.id??'';
  return {game,mode,...readPrefs(uid,game)};
}
export function loadOptions(preferred:string,uid:string):Options {
  const last=lastSelection(uid);
  const game=games.find(g=>g.id===preferred)?.id||last.game||'lol';
  return game===last.game?last:{...last,...readPrefs(uid,game),game};
}

// This tab may navigate away for Steam or Google sign-in. Keep the unsubmitted
// selection for that round trip, then consume it once without starting a queue.
const guestKey='wasd-guest-selection';
let guestDraft:string|null=null;
export function saveGuest(value:Options|null){
  guestDraft=value?JSON.stringify({expires:Date.now()+30*60_000,value}):null;
  try{
    if(guestDraft)sessionStorage.setItem(guestKey,guestDraft);
    else sessionStorage.removeItem(guestKey);
  }catch{ /* In-memory fallback for same-page login. */ }
}
export function guestSelection():Options|undefined{
  try{
    const draft=JSON.parse(guestDraft||sessionStorage.getItem(guestKey)||'null');
    if(!draft||!Number.isFinite(draft.expires)||draft.expires<=Date.now())return;
    const value=draft.value;
    const game=games.find(g=>g.id===value?.game)?.id;
    const extraGames=Array.isArray(value?.extraGames)?Array.from(new Set<string>(value.extraGames.filter(
      (id:unknown)=>id!==game&&games.some(g=>g.id===id)))):[];
    if(game)return {game,...(extraGames.length&&{extraGames}),rank:rankScale(game).includes(value.rank)?value.rank:undefined,mode:value.mode==='competitive'?'competitive':'casual',...preferences(game,value)};
  }catch{ /* Missing or corrupt session data is not a selection. */ }
}
