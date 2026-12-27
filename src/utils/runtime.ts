// Public service. All data belongs to a signed-in WASD player on this origin.
export const apiBase = '/api/1';
export const profileUrl = (id:string) => location.origin + '/#/player/' + encodeURIComponent(id);
export function queueLink(game:string,mode:string) {
  const url=new URL('/',location.origin);
  url.search=new URLSearchParams({game,mode}).toString();
  return url.href;
}
