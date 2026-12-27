import { projectId, publicAnonKey } from './info';

// Set both variables to target a staging project without modifying the original export.
const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();
export const hostedUrl = url ? url.replace(/\/+$/, '') : 'https://' + projectId + '.supabase.co';
export const hostedKey = url || key ? key || '' : publicAnonKey;
export const missingHostedConfig = Boolean(url) !== Boolean(key);
