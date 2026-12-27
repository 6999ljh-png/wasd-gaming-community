import type { SupabaseClient } from '@supabase/supabase-js';
import { hostedKey, hostedUrl } from './connection';
import { standalone } from '../runtime';

// A packaged computer runs its own server and never needs the hosted SDK.
const hosted = standalone ? null : await import('@supabase/supabase-js');
let supabaseInstance: SupabaseClient | undefined;

export function getSupabaseClient() {
  if (!hosted) throw new Error('Supabase is unavailable in local mode');
  return supabaseInstance ??= hosted.createClient(hostedUrl, hostedKey);
}
