import { createContext, useCallback, useContext, useRef, useState, ReactNode, useEffect, type Dispatch, type SetStateAction } from 'react';
import { getSupabaseClient } from '../utils/supabase/client';
import type { Session } from '@supabase/supabase-js';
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

interface UserContextType {
  restoreSession: (session: Session | null) => Promise<boolean>;
  currentUser: UserData | null;
  setCurrentUser: Dispatch<SetStateAction<UserData | null>>;
}

const UserContext = createContext<UserContextType | undefined>(undefined);

export function UserProvider({ children }: { children: ReactNode }) {
  const [currentUser, setCurrentUser] = useState<UserData | null>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);

  const account = useRef<{ id: string; token: string; ready: Promise<boolean> } | null>(null);

  // Password sign-in and the auth listener can report the same session together.
  // Share one profile request and discard responses belonging to a previous login.
  const restoreSession = useCallback((session: Session | null): Promise<boolean> => {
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

  useEffect(() => {
    const { data: { subscription } } = getSupabaseClient().auth.onAuthStateChange((_event, session) => {
      // Supabase sends INITIAL_SESSION on subscription, including signed-out visits.
      void restoreSession(session).finally(() => setIsCheckingAuth(false));
    });
    return () => {
      account.current = null;
      subscription.unsubscribe();
    };
  }, [restoreSession]);

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-purple-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-slate-400">Loading...</p>
        </div>
      </div>
    );
  }

  return (
    <UserContext.Provider value={{ currentUser, setCurrentUser, restoreSession }}>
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