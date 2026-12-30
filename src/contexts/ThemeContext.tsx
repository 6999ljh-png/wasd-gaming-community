import {createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode} from 'react';
import {readDisplayPreference, saveDisplayPreference} from '../utils/displayPreferences';

type Theme = 'dark' | 'light';
export const sizes = [100,120,150,200] as const;
type Appearance = {
  mode: Theme | 'system';
  size: typeof sizes[number];
  solid: boolean;
};
const defaults: Appearance = {mode:'dark', size:100, solid:false};

function load(): Appearance {
  const mode=readDisplayPreference('theme');
  const size=Number(readDisplayPreference('readingSize'));
  return {
    mode:mode==='system'||mode==='light'?mode:'dark',
    size:sizes.find(n=>n===size)??defaults.size,
    solid:readDisplayPreference('reduceTransparency')==='true',
  };
}

interface ThemeContextType extends Appearance {
  theme: Theme;
  change: (changes:Partial<Appearance>)=>void;
  reset: ()=>void;
  toggleTheme: ()=>void;
}
const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export function ThemeProvider({children}:{children:ReactNode}) {
  const [prefs,setPrefs]=useState(load);
  const [system]=useState(()=>window.matchMedia('(prefers-color-scheme: light)'));
  const [light,setLight]=useState(system.matches);
  const theme=prefs.mode==='system'?(light?'light':'dark'):prefs.mode;

  useEffect(()=>{
    const sync=()=>setLight(system.matches);
    system.addEventListener('change',sync);
    sync();
    return ()=>system.removeEventListener('change',sync);
  },[system]);

  useLayoutEffect(()=>{
    const root=document.documentElement;
    root.classList.toggle('light',theme==='light');
    root.classList.toggle('dark',theme==='dark');
    root.dataset.readingSize=String(prefs.size);
    root.toggleAttribute('data-solid',prefs.solid);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',theme==='dark'?'#101118':'#ffffff');
  },[theme,prefs.size,prefs.solid]);

  useEffect(()=>{
    saveDisplayPreference('theme',prefs.mode);
    saveDisplayPreference('readingSize',String(prefs.size));
    saveDisplayPreference('reduceTransparency',String(prefs.solid));
  },[prefs]);

  const change=(next:Partial<Appearance>)=>setPrefs(prev=>({...prev,...next}));
  const toggleTheme=()=>change({mode:theme==='dark'?'light':'dark'});
  return <ThemeContext.Provider value={{...prefs,theme,change,toggleTheme,reset:()=>setPrefs(defaults)}}>
    {children}
  </ThemeContext.Provider>;
}

export function useTheme() {
  const context=useContext(ThemeContext);
  if(!context) throw new Error('useTheme must be used within a ThemeProvider');
  return context;
}
