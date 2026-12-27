// Shared by the build, the deploy job and the public Worker. No credentials.
export const site = 'https://wasd-gaming.shiningorchid8.chatgpt.site';
export const repository = '6999ljh-png/wasd-gaming-community';
export const endpoint = '/api/deploy';
export const maxBytes = 8 * 1024 * 1024;
export const audience = digest => site + endpoint + '/' + digest;

const mime = {
  css: 'text/css; charset=utf-8', html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8', json: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8', svg: 'image/svg+xml', png: 'image/png',
  webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', avif: 'image/avif',
  ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2',
};

// The release cannot add API routes, address user media, or set HTTP headers.
export function contentType(path) {
  if (path.length > 240 || !/^\/(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)+$/.test(path) ||
      /^\/(?:api|media)\//i.test(path) || path === '/version.json') return null;
  const ext = path.split('.').at(-1);
  return Object.hasOwn(mime, ext) ? mime[ext] : null;
}

export function checkFiles(files) {
  if (!files || typeof files !== 'object' || Array.isArray(files)) throw Error('Invalid files');
  const paths = Object.keys(files);
  if (paths.length > 100 || !files['/index.html'] || !files['/offline.html'] ||
      paths.some(path => !contentType(path) || typeof files[path] !== 'string')) {
    throw Error('Invalid public files');
  }
  const html = atob(files['/index.html']);
  const references = [...html.matchAll(/\b(?:src|href)=["'](\/assets\/[^"'?#]+)["']/g)];
  if (!references.some(([,path]) => path.endsWith('.js')) || references.some(([,path]) => !files[path])) {
    throw Error('Missing entry point or linked chunk');
  }
}
