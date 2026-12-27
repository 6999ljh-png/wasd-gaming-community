import type { User } from 'jsr:@supabase/supabase-js@2.49.8';
import * as kv from './kv_store.tsx';

export const preferences = new Set([
  'lol', 'csgo', 'valorant', 'dota2', 'apex', 'overwatch', 'pubg', 'fortnite', 'genshin', 'minecraft',
]);

interface PlayerProfile {
  id: string;
  name: string;
  avatar: string;
  bio?: string;
  level: number;
  experience?: number;
  posts?: number;
  stats?: Partial<Record<'gamesCount' | 'postsCount' | 'commentsCount' | 'likesReceived', number>>;
  gamePreferences?: string[];
  streak?: number;
  createdAt?: string;
}

// Profiles from older releases have a top-level posts count and no stats object.
export function normalizeProfile(profile: PlayerProfile) {
  return {
    ...profile,
    experience: profile.experience ?? 0,
    gamePreferences: profile.gamePreferences ?? [],
    stats: {
      gamesCount: 0, postsCount: profile.posts ?? 0, commentsCount: 0, likesReceived: 0,
      ...profile.stats,
    },
  };
}

export function publicProfile(profile: PlayerProfile) {
  const { id, name, avatar, bio, level, experience, stats, gamePreferences, streak, createdAt } = normalizeProfile(profile);
  return { id, name, avatar, bio, level, experience, stats, gamePreferences, streak, createdAt };
}

export async function ensureProfile(user: User) {
  const key = `user:${user.id}`;
  const existing = await kv.get(key);
  if (existing?.stats && existing.experience != null) return normalizeProfile(existing);
  const name = user.user_metadata?.name || user.user_metadata?.full_name || 'Player';
  const profile = normalizeProfile(existing || {
    id: user.id, email: user.email, name,
    avatar: user.user_metadata?.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(name)}`,
    bio: '', level: 1, score: 0, posts: 0, createdAt: new Date().toISOString(),
  });
  await kv.set(key, profile);
  return profile;
}
