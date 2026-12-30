// Preference persistence is optional. Browsers can deny access to the storage
// object itself, or allow reads but reject writes when the origin is full.
type Preference = 'theme' | 'language' | 'readingSize' | 'reduceTransparency';

export function readDisplayPreference(key: Preference) {
  try { return localStorage.getItem(key); }
  catch { return null; }
}

export function saveDisplayPreference(key: Preference, value: string) {
  try { localStorage.setItem(key, value); }
  catch { /* The active tab still uses the selection held in React state. */ }
}
