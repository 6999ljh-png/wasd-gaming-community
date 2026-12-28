import type {Rules} from '../components/GameRules';
import type { Options } from '../hooks/useDuo';
import { games } from './games';

export const regions=['any','cn','asia','na','eu','oce'] as const;
export type Region=typeof regions[number];
export const styles=['any','relaxed','focus','learn','guide'] as const;
export const languages=['any','zh','en','ja','ko'] as const;
export type Preferences={rules?:Rules;region:Region;skill:number;sameMic:boolean;style?:typeof styles[number];language?:typeof languages[number]};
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
export function readPrefs(uid:string,game:string):Preferences & {mic:boolean} {
  let mic=true;
  try{
    mic=localStorage.getItem('randomMatch_micPref')!=='false';
    const saved=JSON.parse(localStorage.getItem(prefKey(uid,game))||'null');
    if(regions.includes(saved?.region)&&Number.isInteger(saved.skill)&&saved.skill>=0&&saved.skill<=4){
      return {rules:saved.rules||{},style:styles.includes(saved.style)?saved.style:'any',language:languages.includes(saved.language)?saved.language:'any',
        region:saved.region,skill:saved.skill,sameMic:saved.sameMic===true,mic:saved.mic!==false};
    }
  }catch{ /* Private mode may disable persistent storage. */ }
  return {rules:{},region:'any',style:'any',language:'any',skill:0,sameMic:false,mic};
}
export function rememberPrefs(uid:string,{game,mode,region,skill,sameMic,mic,style,language,rules}:Options){
  try{
    localStorage.setItem(prefKey(uid,game),JSON.stringify({rules,region,skill,sameMic,mic,style,language}));
    localStorage.setItem('wasd-duo-last:'+uid,game);
    localStorage.setItem('wasd-duo-mode:'+uid,mode);
  }catch{ /* Storage is optional. */ }
}

export function setInviteMode(uid:string,mode:string|null) {
  try{localStorage.setItem('wasd-duo-mode:'+uid,mode==='competitive'?'competitive':'casual');}catch{}
}

export function loadOptions(preferred:string,uid:string): Options {
  let last:string|null=preferred,mode:Options['mode']='casual';
  try {
    last=preferred||localStorage.getItem('wasd-duo-last:'+uid)||localStorage.getItem('randomMatch_lastGame');
    const stored=localStorage.getItem('wasd-duo-mode:'+uid)||localStorage.getItem('randomMatch_lastMode');
    if(stored==='competitive')mode='competitive';
  } catch { /* Defaults also work in private browsing. */ }
  const game=games.find(g=>g.id===last)?.id??'lol';
  return {game,mode,...readPrefs(uid,game)};
}
