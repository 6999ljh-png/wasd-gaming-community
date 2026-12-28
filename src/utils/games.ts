import type { Language } from '../contexts/LanguageContext';
import lolIcon from '../assets/games/lol.svg?no-inline';
import valorantIcon from '../assets/games/valorant.png';
import cs2Icon from '../assets/games/cs2.png';
import apexIcon from '../assets/games/apex.png';
import genshinIcon from '../assets/games/genshin.jpg';
import ow2Icon from '../assets/games/ow2.png';
import minecraftIcon from '../assets/games/minecraft.jpg';
import dota2Icon from '../assets/games/dota2.png';

import delta from '../assets/games/delta.png';
import naraka from '../assets/games/naraka.png';
import pubg from '../assets/games/pubg.png';
import honor from '../assets/games/honor.jpg';
import peace from '../assets/games/peace.jpg';
import idv from '../assets/games/idv.jpg';
import dst from '../assets/games/dst.png';
import itt from '../assets/games/itt.png';
import siege from '../assets/games/siege.png';
import fortnite from '../assets/games/fortnite.jpg';
import rift from '../assets/games/rift.jpg';
import spatula from '../assets/games/spatula.jpg';
import eggy from '../assets/games/eggy.jpg';
import cook from '../assets/games/cook.png';
import pal from '../assets/games/pal.png';
import stardew from '../assets/games/stardew.jpg';
import catalog from './catalog.json';
const icons:Record<string,string>={lol:lolIcon,valorant:valorantIcon,cs2:cs2Icon,apex:apexIcon,genshin:genshinIcon,
  ow2:ow2Icon,minecraft:minecraftIcon,dota2:dota2Icon,delta,naraka,pubg,honor,peace,idv,dst,itt,
  siege,fortnite,rift,spatula,eggy,cook,pal,stardew};
export const games = catalog.map(g=>({...g,icon:icons[g.id]}));
export type Game = typeof games[number];
const compact = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s:：'’._-]/g, '');
const lookup=new Map(games.flatMap(g=>[g.id,g.title,g.en,g.tw,...g.aliases].map(n=>[compact(n),g] as const)));
export const gameFor=(value?:string)=>value?lookup.get(compact(value)):undefined;
export const gameTitle = (game: Game, language: Language) => language === 'en' ? game.en : language === 'zh-TW' ? game.tw : game.title;
const genres:Record<string,[string,string]>={
  Strategy:['策略','策略'],Party:['派对','派對'],Simulation:['模拟经营','模擬經營'],
  Sandbox:['沙盒','沙盒'],Action:['动作','動作'],'Battle Royale':['战术竞技','戰術競技'],
  Adventure:['合作冒险','合作冒險'],Survival:['生存','生存'],Asymmetric:['非对称对抗','非對稱對抗']
};
export const genreLabel=(g:Game,language:Language)=>
  language==='en'?g.genre:genres[g.genre]?.[language==='zh-CN'?0:1]??g.genre;
const matchWords:Record<string,string>={phone:'手游手机手遊手機mobile',pc:'电脑電腦端游端遊',ps:'主机主機playstation',xbox:'主机主機',switch:'主机主機',
  '合作':'coop co-op 合作', '射击':'射擊shooterfps','竞技':'競技competitive','冒险':'冒險adventure','动作':'動作action','生存':'survival','模拟':'模擬simulation','派对':'派對party','策略':'strategy'};
export const gameMatches=(g:Game,search:string)=>{
  const terms=[g.title,g.id,g.tw,g.genre,g.en,...genres[g.genre]||[],...g.aliases,...g.tags,...g.platform,...[...g.platform,...g.tags].map(v=>matchWords[v]||'')].map(compact);
  return search.toLowerCase().trim().split(/\s+/).every(w=>terms.some(name=>name.includes(compact(w))));
};
export const maxTeam=(game:string)=>gameFor(game)?.maxPlayers??5;
export const categories = ['all','team','guide','discussion','highlight'] as const;
export type Category = typeof categories[number];
export function categoryLabel(key: string, language: Language) {
  const labels: Record<string, string[]> = {
    all: ['全部', 'All', '全部'], team: ['找搭子', 'Team up', '找隊友'], guide: ['攻略', 'Guides', '攻略'],
    discussion: ['讨论', 'Discussion', '討論'], highlight: ['精彩瞬间', 'Highlights', '精彩瞬間'],
    video: ['视频', 'Video', '影片'],
  };
  return (labels[key] ?? labels.discussion)[language === 'en' ? 1 : language === 'zh-TW' ? 2 : 0];
}

export function timeAgo(iso: string, lang: Language) {
  const elapsed = Math.max(0,(Date.now() - Date.parse(iso)) / 1000);
  if (!Number.isFinite(elapsed)) return '';
  if (elapsed < 60) return lang === 'en' ? 'Just now' : lang === 'zh-TW' ? '剛剛' : '刚刚';
  const [unit, divisor] = elapsed < 3600 ? ['minute', 60] as const : elapsed < 86400 ? ['hour',3600] as const : ['day',86400] as const;
  return new Intl.RelativeTimeFormat(lang, { numeric:'auto' }).format(-Math.floor(elapsed/divisor), unit);
}
