import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { extname, join, resolve } from 'node:path';
import { openDatabase } from './postgres.mjs';
import { connect } from './bridge.mjs';
import { singleInstance } from './launcher.mjs';
import { accounts } from './accounts.mjs';
import { seedExample } from './sample.mjs';
import app from '../src/supabase/functions/server/index.tsx';

const root = fileURLToPath(new URL('./', import.meta.url));
const arg = (name, fallback) => process.argv.includes(name) ? process.argv[process.argv.indexOf(name)+1] : fallback;
const sample = process.argv.includes('--sample');
const port = Number(arg('--port', process.env.PORT || (sample ? 3001 : 3000)));
const host = arg('--host','127.0.0.1');
const directory = resolve(process.env.WASD_DATA_DIR || join(root, sample ? 'sample-data' : 'my-data'));
const media = join(directory,'media');
const site = join(root,'site');
const mime = {
  '.css':'text/css', '.html':'text/html', '.js':'text/javascript', '.svg':'image/svg+xml',
  '.png':'image/png', '.jpg':'image/jpeg', '.webp':'image/webp', '.gif':'image/gif',
  '.txt':'text/plain; charset=utf-8', '.ico':'image/x-icon', '.json':'application/json', '.woff2':'font/woff2',
};
await mkdir(media, {recursive:true});
const launched = singleInstance(directory);
if (!launched) process.exit(0);
console.log('正在启动 WASD，请稍候…');
const html = (await readFile(join(site,'index.html'),'utf8')).replace('<head>', '<head>' +
  '<meta name="wasd-mode" content="local"/>' + (sample ? '<meta name="wasd-sample" content="enabled"/>' : ''));
const database = await openDatabase(join(directory,'db'), join(root,'migrations'));
if (sample) await seedExample(database);
const auth = accounts(database, sample);
connect(database, auth.find);
const clients = new Set();

// In this distribution notifications stay on this machine. No third party relay.
await database.exec(`
  create or replace function public.wasd_local_wake() returns trigger language plpgsql as $$
  begin
    perform pg_notify('wasd_local', json_build_object('id', new.user_id, 'type', new.type)::text);
    return new;
  end;
  $$;
  create or replace trigger wasd_local after insert or update on public.wasd_signals
    for each row execute function public.wasd_local_wake();
`);
await database.listen('wasd_local', raw => {
  const { id, type } = JSON.parse(raw);
  for (const client of clients) {
    if (client.id === id) client.res.write('data: ' + type + '\n\n');
  }
});
const pulse = setInterval(async () => {
  for (const client of clients) {
    if (!await auth.find(client.sid)) client.res.end();
    else client.res.write(': keep-alive\n\n');
  }
}, 15000);
function subscribe(req,res,account) {
  if (!account) { res.writeHead(401).end(); return; }
  res.writeHead(200, { 'Content-Type':'text/event-stream', 'Cache-Control':'no-cache, no-transform',
    'Connection':'keep-alive', 'X-Accel-Buffering':'no' });
  res.write('retry: 2200\n\n');
  const client = { id:account.id, sid:auth.sessionId(req), res };
  clients.add(client);
  res.on('close', () => clients.delete(client));
}
async function upload(account,body,send) {
  if (!account) return send(401);
  const match = typeof body.image === 'string' && /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(body.image);
  if (!match) return send(400);
  const data = Buffer.from(match[2],'base64');
  if (data.length < 12 || data.length > 5 * 1024 * 1024) return send(400);
  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const prefix = { jpg:'ffd8ff', png:'89504e47', gif:'47494638', webp:'52494646' }[ext];
  if (!data.subarray(0, 4).toString('hex').startsWith(prefix)) return send(400);
  const filename = randomUUID() + '.' + ext;
  await writeFile(join(media,filename),data);
  return send(200,{ success:true, url:'/media/' + filename });
}

async function handle(req,res) {
  const url = new URL(req.url, 'http://localhost');
  const api = /^\/api\/(1|2)(\/.*)$/.exec(url.pathname);
  const send = (status, value = {error:status}) => {
    res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
    res.end(JSON.stringify(value));
  };
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','same-origin');
  if (api) {
    const [,slot,path] = api;
    if (slot === '2' && !sample) return send(404);
    if (req.headers['sec-fetch-site'] === 'cross-site') return send(403);
    if (req.headers.origin && ![req.headers.host,process.env.CODEX_PREVIEW_HOST]
        .includes(URL.canParse(req.headers.origin) ? new URL(req.headers.origin).host : '')) return send(403);
    const sid = auth.sessionId(req);
    if (path === '/signals' && req.method === 'GET') return subscribe(req,res,await auth.find(sid));
    const chunks = [];
    let length = 0;
    for await (const chunk of req) {
      length += chunk.length;
      if (length > 8 * 1024 * 1024) return send(413);
      chunks.push(chunk);
    }
    const text = Buffer.concat(chunks).toString();
    let body;
    try { body = text && JSON.parse(text); } catch { return send(400); }
    if (path.startsWith('/session')) return auth.session(req,res,slot,path,body || {}, send);
    if (path.startsWith('/auth/') && path !== '/auth/user') return send(404);
    if (path === '/upload/avatar' || path === '/upload/post-image') return upload(await auth.find(sid),body || {},send);
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (sid) headers.set('Authorization','Bearer ' + sid);
    const response = await app.fetch(new Request('http://localhost/make-server-b33c7dce' + path + url.search,{
      method:req.method, headers, body:text || undefined,
    }));
    res.writeHead(response.status, { 'Content-Type':response.headers.get('content-type') || 'application/json',
      'Cache-Control':'no-store' });
    res.end(Buffer.from(await response.arrayBuffer()));
    return;
  }
  if (!['GET','HEAD'].includes(req.method)) return send(405);
  if (url.pathname === '/' || url.pathname === '/index.html') {
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
    res.end(html);
    return;
  }
  const ext = extname(url.pathname);
  if (!Object.hasOwn(mime, ext) || !/^\/[A-Za-z0-9_.\/-]+$/.test(url.pathname) || url.pathname.includes('..')) return send(404);
  const file = /^\/media\/[a-f\d-]+\.(jpg|gif|webp|png)$/.test(url.pathname)
    ? join(directory,url.pathname) : join(site,url.pathname);
  if (!(await stat(file).catch(() => null))?.isFile()) return send(404);
  res.writeHead(200, {'Content-Type':mime[ext], 'Cache-Control':url.pathname.startsWith('/assets/')
    ? 'public,max-age=31536000,immutable' : 'no-cache'});
  res.end(await readFile(file));
}

const server = createServer((req,res) => {
  handle(req,res).catch(error => {
    console.error('Request failed:',error.message);
    if (!res.headersSent) res.writeHead(500,{'Content-Type':'application/json'});
    res.end('{"error":"Internal error"}');
  });
});
let alternate = false;
server.on('error',async error => {
  if (error.code === 'EADDRINUSE' && process.argv.includes('--open') && !alternate) {
    alternate = true;
    server.listen(0,host);
    return;
  }
  console.error(error.code === 'EADDRINUSE' ? '端口已被占用，请使用 --port 指定其他端口。' : error.message);
  clearInterval(pulse);
  await database.close();
  process.exitCode = 1;
});
server.on('listening',() => {
  const bound = server.address().port;
  console.log('WASD ' + (sample ? '体验版' : '游戏社区') + ' · http://127.0.0.1:' + bound);
  console.log('保持窗口打开。停止服务请按 Ctrl+C。');
  launched(bound);
});
server.listen(port,host);
let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(pulse);
  for (const {res} of clients) res.end();
  await new Promise(resolve => server.close(resolve));
  await database.close();
}
process.once('SIGTERM',shutdown);
process.once('SIGINT',shutdown);
