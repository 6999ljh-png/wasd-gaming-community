import { hostedUrl } from './supabase/connection';

export const standalone = !!document.querySelector('meta[name="wasd-mode"][content="local"]');
export const sample = standalone && !!document.querySelector('meta[name="wasd-sample"]');
const params = new URLSearchParams(location.search);
if (sample && params.has('player')) {
  sessionStorage.setItem('wasd-slot', params.get('player') === '2' ? '2' : '1');
}
export const slot = sample && sessionStorage.getItem('wasd-slot') === '2' ? '2' : '1';
export const apiBase = standalone
  ? '/api/' + slot
  : hostedUrl + '/functions/v1/make-server-b33c7dce';

export function secondPlayer(game: string, mode: string) {
  const url = new URL('/', location.origin);
  url.search = new URLSearchParams({ player: slot === '1' ? '2' : '1', game, mode }).toString();
  return url.href;
}
export const profileUrl = (id: string) => location.origin + '/#/player/' + encodeURIComponent(id);
