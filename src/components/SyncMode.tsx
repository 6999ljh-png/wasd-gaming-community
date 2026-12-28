import { useCommunity } from '../contexts/CommunityContext';
import { useLanguage } from '../contexts/LanguageContext';

export function SyncMode() {
  const { connected } = useCommunity();
  const { l } = useLanguage();
  return <span className="sync-mode" data-live={connected}>
    {connected?l('实时同步','Live','即時同步'):l('定时刷新','Auto-refresh','定時更新')}
  </span>;
}
