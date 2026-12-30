import type {RefObject} from 'react';
import {Check, Monitor, Moon, Sun} from 'lucide-react';
import {useLanguage} from '../contexts/LanguageContext';
import {sizes,useTheme} from '../contexts/ThemeContext';
import {Sheet} from './Surface';

export function Appearance({close,trigger}:{close:()=>void;trigger:RefObject<HTMLButtonElement>}) {
  const {l}=useLanguage();
  const {mode,size,solid,change,reset}=useTheme();
  const themes=[
    ['dark',Moon,l('深色','Dark')],
    ['light',Sun,l('浅色','Light','淺色')],
    ['system',Monitor,l('跟随系统','System','跟隨系統')]
  ] as const;
  return <Sheet className="appearance" title={l('外观与阅读','Display & reading','外觀與閱讀')}
    onClose={close} returnFocus={trigger}>
    <div className="appearance-scroll">
      <fieldset>
        <legend>{l('主题','Theme','主題')}</legend>
        <div className="appearance-modes">
          {themes.map(([key,Icon,name])=><label key={key}>
            <input type="radio" name="theme" value={key} checked={mode===key} onChange={()=>change({mode:key})}/>
            <Icon size={21} aria-hidden/>{name}
            {mode===key&&<Check size={14} aria-hidden/>}
          </label>)}
        </div>
      </fieldset>
      <fieldset>
        <legend>{l('阅读字号','Reading size','閱讀字級')}</legend>
        <div className="appearance-size">
          {sizes.map(n=><label key={n}>
            <input type="radio" name="size" value={n} checked={size===n} onChange={()=>change({size:n})}/>
            {n}%
          </label>)}
        </div>
        <p className="type-sample">{l('选好游戏，找个合拍的队友。','Pick a game and find a teammate.','選好遊戲，找個合拍的隊友。')}</p>
      </fieldset>
      <button type="button" className="solid-option" role="switch" aria-checked={solid}
        aria-describedby="solid-hint" onClick={()=>change({solid:!solid})}>
        {l('减少透明效果','Reduce transparency','減少透明效果')}<span aria-hidden="true"/>
      </button>
      <p id="solid-hint">{l('让导航和弹窗使用不透明的背景。','Use solid backgrounds for navigation and dialogs.','讓導覽和彈窗使用不透明的背景。')}</p>
    </div>
    <footer>
      <button className="text-link" onClick={reset}>{l('恢复默认','Reset','恢復預設')}</button>
      <button className="btn solid" onClick={close}>{l('完成','Done')}</button>
    </footer>
  </Sheet>;
}
