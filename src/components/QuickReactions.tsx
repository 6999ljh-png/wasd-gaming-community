import { useState, useEffect, useRef } from 'react';
import { motion, useInView } from 'motion/react';
import { useUser } from '../contexts/UserContext';
import { useLanguage } from '../contexts/LanguageContext';
import { communityApi } from '../utils/communityApi';
import { publicAnonKey } from '../utils/supabase/info';

const reactions = [
  { emoji: '👍', en: 'Like', 'zh-CN': '赞', 'zh-TW': '讚' },
  { emoji: '😂', en: 'Funny', 'zh-CN': '好笑', 'zh-TW': '好笑' },
  { emoji: '😭', en: 'Sad', 'zh-CN': '难过', 'zh-TW': '難過' },
  { emoji: '🔥', en: 'Fire', 'zh-CN': '太燃了', 'zh-TW': '太燃了' },
  { emoji: '💯', en: 'Perfect', 'zh-CN': '满分', 'zh-TW': '滿分' },
  { emoji: '👏', en: 'Applause', 'zh-CN': '鼓掌', 'zh-TW': '鼓掌' },
];

interface ResponseData {
  reactions: Record<string, { count: number; users: string[] }>;
}

export function QuickReactions({ postId }: { postId: string }) {
  const { currentUser } = useUser();
  const { t, language } = useLanguage();
  const [counts, setCounts] = useState<ResponseData['reactions']>({});
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const group = useRef<HTMLDivElement>(null);
  const visible = useInView(group, { once: true, margin: '200px' });
  const path = '/posts/' + encodeURIComponent(postId) + '/reactions';

  useEffect(() => {
    if (!visible) return;
    let active = true;
    setPending(true);
    communityApi<ResponseData>(publicAnonKey, path)
      .then(data => { if (active) setCounts(data.reactions); })
      .catch(() => { if (active) setError('forum.reactionFailed'); })
      .finally(() => { if (active) setPending(false); });
    return () => { active = false; };
  }, [path, visible]);

  async function toggle(emoji: string) {
    if (!currentUser?.accessToken) return setError('forum.reactionLogin');
    setPending(true);
    setError('');
    try {
      const data = await communityApi<ResponseData>(currentUser.accessToken, path, { emoji });
      setCounts(data.reactions);
    } catch {
      setError('forum.reactionFailed');
    } finally {
      setPending(false);
    }
  }

  return (
    <div ref={group} className="flex items-center gap-1.5 flex-wrap" aria-busy={pending}>
      {reactions.map(option => {
        const { emoji } = option;
        const count = counts[emoji]?.count || 0;
        const pressed = Boolean(currentUser && counts[emoji]?.users.includes(currentUser.id));
        return (
          <motion.button
            key={emoji}
            type="button"
            disabled={pending}
            title={option[language]}
            aria-pressed={pressed}
            onClick={() => toggle(emoji)}
            whileHover={{ scale: 1.1 }}
            whileTap={{ scale: 0.95 }}
            className={`flex items-center gap-1 px-2 py-1 rounded-full text-sm transition-all duration-200 ${
              pressed ? 'bg-purple-500/30 ring-1 ring-purple-500/50 text-purple-300'
                : 'bg-slate-800/50 hover:bg-slate-700/50 text-slate-400'
            }`}
          >
            <span className="text-base leading-none">{emoji}</span>
            {count > 0 && <span className="text-xs font-medium">{count}</span>}
          </motion.button>
        );
      })}
      {error && <span role="alert" className="community-error">{t(error)}</span>}
    </div>
  );
}
