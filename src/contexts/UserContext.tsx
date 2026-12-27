import { createContext, useCallback, useContext, useRef, useState, ReactNode, useEffect, type Dispatch, type SetStateAction } from 'react';
import { getSupabaseClient } from '../utils/supabase/client';
import { sample, standalone, slot } from '../utils/runtime';
import { useLanguage } from './LanguageContext';
import { communityApi } from '../utils/communityApi';

export interface UserData {
  id: string;
  name: string;
  email: string;
  avatar: string;
  bio?: string;
  level: number;
  experience: number;
  stats: {
    gamesCount: number;
    postsCount: number;
    commentsCount: number;
    likesReceived: number;
  };
  streak?: number;  // Positive for win streak, negative for loss streak
  gamePreferences?: string[];  // Array of preference IDs
  accessToken?: string;
}

type Session = { user: { id: string }; access_token: string; sample?: boolean };

interface UserContextType {
  isSample: boolean;
  localLogin: (action: 'login' | 'signup' | 'demo', body?: object) => Promise<boolean>;
  logout: () => Promise<void>;
  recovery: boolean;
  closeRecovery: () => void;
  restoreSession: (session: Session | null) => Promise<boolean>;
  currentUser: UserData | null;
  setCurrentUser: Dispatch<SetStateAction<UserData | null>>;
}

const UserContext = createContext<UserContextType | undefined>(undefined);

export function UserProvider({ children }: { children: ReactNode }) {
  const [currentUser, setCurrentUser] = useState<UserData | null>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);

  const [isSample, setSample] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const { t } = useLanguage();
  const account = useRef<{ id: string; token: string; ready: Promise<boolean> } | null>(null);

  // Password sign-in and the auth listener can report the same session together.
  // Share one profile request and discard responses belonging to a previous login.
  const restoreSession = useCallback((session: Session | null): Promise<boolean> => {
    setSample(Boolean(session?.sample));
    if (!session) {
      account.current = null;
      setCurrentUser(null);
      return Promise.resolve(false);
    }

    const { user: { id }, access_token: token } = session;
    const existing = account.current;
    if (existing?.id === id) {
      if (existing.token !== token) {
        existing.token = token;
        setCurrentUser(prev => prev?.id === id ? { ...prev, accessToken: token } : prev);
      }
      return existing.ready;
    }

    setCurrentUser(null);
    const next = { id, token, ready: Promise.resolve(false) };
    account.current = next;
    next.ready = communityApi<{ user: UserData }>(token, '/auth/user')
      .then(({ user }) => {
        if (account.current !== next) return false;
        if (user.id !== id) throw new Error('Unexpected profile');
        setCurrentUser({ ...user, accessToken: next.token });
        if (window.location.hash.includes('access_token=')) {
          window.history.replaceState(null, '', window.location.pathname + window.location.search);
        }
        return true;
      })
      .catch(() => {
        if (account.current === next) account.current = null;
        return false;
      });
    return next.ready;
  }, []);

  const localLogin = useCallback(async (action: 'login' | 'signup' | 'demo', body = {}) => {
    const data = await communityApi<{ id: string; sample: boolean }>('', '/session/' + action, body);
    localStorage.removeItem('wasd-out-' + slot);
    const restored = await restoreSession({ user: { id: data.id }, access_token: 'local', sample: data.sample });
    localStorage.setItem('wasd-account-' + slot, data.id);
    return restored;
  }, [restoreSession]);

  const logout = useCallback(async () => {
    if (standalone) {
      await communityApi('', '/session/logout', {});
      localStorage.setItem('wasd-out-' + slot, '1');
      localStorage.setItem('wasd-account-' + slot, '');
    } else {
      const { error } = await getSupabaseClient().auth.signOut();
      if (error) throw error;
    }
    await restoreSession(null);
  }, [restoreSession]);

  useEffect(() => {
    if (standalone) {
      let generation = 0;
      const restore = async (initial = false) => {
        const current = ++generation;
        const data = await communityApi<{ id?: string; sample?: boolean }>('', '/session');
        if (current !== generation) return;
        if (data.id) await restoreSession({ user: { id: data.id }, access_token: 'local', sample: data.sample });
        else if (initial && sample && !localStorage.getItem('wasd-out-' + slot)) await localLogin('demo');
        else await restoreSession(null);
      };
      const changed = (event:StorageEvent) => {
        if (event.key !== 'wasd-account-' + slot || event.newValue === account.current?.id) return;
        // Drop the old tab's private data immediately, then re-check the HttpOnly cookie.
        void restoreSession(null);
        void restore().catch(() => {});
      };
      const expired = () => { if (account.current) void restore().catch(() => {}); };
      window.addEventListener('storage',changed);
      window.addEventListener('wasd-expired',expired);
      void restore(true).catch(() => restoreSession(null)).finally(() => setIsCheckingAuth(false));
      return () => {
        ++generation;
        window.removeEventListener('storage',changed);
        window.removeEventListener('wasd-expired',expired);
      };
    }
    const { data: { subscription } } = getSupabaseClient().auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      void restoreSession(session).finally(() => setIsCheckingAuth(false));
    });
    return () => {
      account.current = null;
      subscription.unsubscribe();
    };
  }, [restoreSession, localLogin]);

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-purple-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-slate-400">{t('common.loading')}</p>
        </div>
      </div>
    );
  }

  return (
    <UserContext.Provider value={{ currentUser, setCurrentUser, restoreSession, localLogin, isSample, logout, recovery, closeRecovery: () => setRecovery(false) }}>
      {children}
    </UserContext.Provider>
  );
}

export function useUser() {
  const context = useContext(UserContext);
  if (context === undefined) {
    throw new Error('useUser must be used within a UserProvider');
  }
  return context;
}