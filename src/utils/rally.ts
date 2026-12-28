import type {Region} from './duoPrefs';
import type {Rules} from '../components/GameRules';
import {maxTeam} from './games';

export type Plan={
  capacity:number;requireMic:boolean;approval:boolean;rules:Rules;mode:string;region:Region;starts:number|null;mic:boolean;
};
export type RallyCard={
  capacity:number;requireMic:number;approval:number;rules:Rules;mode:string;region:Region;starts:number;game:string;
  expires:number;active:boolean;eligible:boolean;launched:number;members:number;
};
export type DetailCard=RallyCard&{offer:string;approved:0|1|null;inside:boolean;host:boolean};
export type RallyMember={id:string;request:string;name:string;avatar:string;approved:number};
export function newPlan(game:string):Plan{
  return {capacity:Math.min(3,maxTeam(game)),requireMic:false,approval:false,rules:{},mode:'casual',region:'any',starts:null,mic:false};
}
export const localDate=(ms:number)=>{
  const date=new Date(ms);
  return new Date(ms-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
};
export const displayTime=(ms:number,lang:string)=>new Date(ms).toLocaleString(lang,{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
