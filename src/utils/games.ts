import type { Language } from '../contexts/LanguageContext';
import lolIcon from '../assets/games/lol.svg?no-inline';
import valorantIcon from '../assets/games/valorant.png';
import cs2Icon from '../assets/games/cs2.png';
import apexIcon from '../assets/games/apex.png';
import genshinIcon from '../assets/games/genshin.jpg';
import ow2Icon from '../assets/games/ow2.png';
import minecraftIcon from '../assets/games/minecraft.jpg';
import dota2Icon from '../assets/games/dota2.png';

export const games = [
  { id: 'lol', icon: lolIcon, title: '英雄联盟', tw:'英雄聯盟', en:'League of Legends', genre:'MOBA' },
  { id: 'valorant', icon: valorantIcon, title: '无畏契约', tw:'特戰英豪', en:'Valorant', genre:'FPS' },
  { id: 'cs2', icon: cs2Icon, title: 'CS2', tw:'CS2', en:'CS2', genre:'FPS' },
  { id: 'apex', icon: apexIcon, title: 'Apex 英雄', tw:'Apex 英雄', en:'Apex Legends', genre:'FPS' },
  { id: 'genshin', icon: genshinIcon, title: '原神', tw:'原神', en:'Genshin Impact', genre:'RPG' },
  { id: 'ow2', icon: ow2Icon, title: '守望先锋 2', tw:'鬥陣特攻 2', en:'Overwatch 2', genre:'FPS' },
  { id: 'minecraft', icon: minecraftIcon, title: '我的世界', tw:'Minecraft', en:'Minecraft', genre:'Sandbox' },
  { id: 'dota2', icon: dota2Icon, title: 'Dota 2', tw:'Dota 2', en:'Dota 2', genre:'MOBA' },
];
export type Game = typeof games[number];
const compact = (s: string) => s.toLowerCase().replace(/\s/g, '');
export function gameFor(value?: string) {
  if (!value) return;
  const normalized = compact(value);
  const key = ({ csgo:'cs2','cs:go':'cs2',overwatch:'ow2','守望先锋':'ow2',apexlegends:'apex',瓦罗兰特:'valorant',瓦洛兰特:'valorant' } as Record<string, string>)[normalized] || normalized;
  return games.find(g => [g.id, g.title, g.en, g.tw].some(name => compact(name) === key));
}
export const gameTitle = (game: Game, language: Language) => language === 'en' ? game.en : language === 'zh-TW' ? game.tw : game.title;
export const gameMatches = (game: Game, search: string) => compact([game.title, game.id, game.tw, game.genre, game.en].join(' ')).includes(compact(search));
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
