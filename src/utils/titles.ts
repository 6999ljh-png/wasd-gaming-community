import {useLanguage} from '../contexts/LanguageContext';
export function useTitles():Record<string,string>{
  const {l}=useLanguage();
  return {
    debut:l('初次发声','First Voice','初次發聲'),curious:l('多游玩家','Explorer','多遊玩家'),
    friendly:l('热心队友','Conversationalist','熱心隊友'),popular:l('人气新星','Rising Star','人氣新星'),
    regular:l('全勤一周','Week Streak','全勤一週'),veteran:l('常驻玩家','Regular','常駐玩家'),
    active:l('任务达人','Achiever','任務達人'),writer:l('社区作者','Author','社群作者')
  };
}
