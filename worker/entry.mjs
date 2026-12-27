import api from './app.mjs';
import embedded from 'wasd:assets';
import { frontend } from './frontend.mjs';
import { endpoint } from './release-format.mjs';
import { deploy } from './releases.mjs';

export default {
  fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (path === endpoint) return deploy(request, env.BUCKET, embedded);
    if (path.startsWith('/api/') || path.startsWith('/media/')) return api.fetch(request, env, ctx);
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, {status:405});
    return frontend(path, request.method === 'HEAD', env.BUCKET, embedded);
  },
};
