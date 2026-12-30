// Never cache a signed-in page, an API response or a chat history.
const CACHE = 'wasd-offline-online-v2';

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(['/offline.html','/offline.js'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('wasd-offline-') && key !== CACHE)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname === '/offline.js' && request.destination === 'script') {
    event.respondWith(caches.match('/offline.js', {cacheName:CACHE}).then(hit => hit || fetch(request)));
  } else if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('/offline.html', {cacheName:CACHE})));
  }
});

// A newly deployed client checks this before enabling stories. The previous
// service worker displayed every push as a match alert.
self.addEventListener('message', event => {
  if (event.data?.type === 'wasd-story-support') event.ports?.[0]?.postMessage('stories-v1');
});

const notices = {
  'wasd-duo': ['有玩家正在找队友，回到 WASD 查看匹配机会。',
    'Someone is looking for a teammate. Open WASD to check.', '有玩家正在找隊友，回到 WASD 查看配對機會。'],
  'wasd-stories': ['好友更新了动态，点开查看。',
    'Your friends have new stories. Tap to view.', '好友更新了動態，點開查看。'],
  'wasd-story-test': ['这是一条测试提醒，你可以在这台设备上接收好友动态了。',
    'Test notification received. This device can receive friend story alerts.', '這是一則測試提醒，你可以在這台裝置上接收好友動態了。'],
  'wasd-update': ['打开 WASD 查看新消息。', 'Open WASD to check for updates.', '開啟 WASD 查看新訊息。']
};

self.addEventListener('push', event => {
  let lang = self.navigator.language || 'zh';
  // Match alerts intentionally have no payload. Never display text, links or
  // account information from a payload on the lock screen.
  let tag = 'wasd-duo';
  if (event.data) {
    tag = 'wasd-update';
    try {
      const info = event.data.json();
      if (info?.v === 1 && ['stories','story-test'].includes(info.kind)) {
        tag = 'wasd-' + info.kind;
        if (['en','zh-CN','zh-TW'].includes(info.locale)) lang = info.locale;
      }
    } catch { /* Unknown messages get a generic, visible notification. */ }
  }
  const body = notices[tag][/^en/i.test(lang) ? 1 : /^zh-(TW|HK|Hant)/i.test(lang) ? 2 : 0];
  event.waitUntil((async () => {
    await self.registration.showNotification('WASD', {body, tag, icon:'/wasd-192.png'});
    if (tag === 'wasd-stories') {
      try { await self.navigator.setAppBadge?.(); } catch { /* Optional Home Screen dot. */ }
    }
  })());
});

// A restored tab may still have the previous release or be starting up.
// Ask for acknowledgement before relying on it to handle a story tap.
function tellClient(client,type) {
  if (type === 'wasd-open-match' || typeof MessageChannel === 'undefined') {
    client.postMessage({type});
    return Promise.resolve(true);
  }
  const {port1,port2} = new MessageChannel();
  return new Promise(resolve => {
    const finish = ok => {clearTimeout(timer);port1.close();resolve(ok);};
    const timer = setTimeout(() => finish(false),1200);
    port1.onmessage = event => finish(event.data === 'received');
    client.postMessage({type},[port2]);
  });
}

self.addEventListener('notificationclick', event => {
  const tag = event.notification.tag;
  event.notification.close();
  event.waitUntil((async () => {
    const [type,route] = tag === 'wasd-stories' ? ['wasd-open-stories','/#/forum/unread'] :
      tag === 'wasd-story-test' ? ['wasd-story-settings','/#/privacy/stories'] :
      tag === 'wasd-duo' ? ['wasd-open-match','/#/home'] : [null,'/#/home'];
    const windows = await self.clients.matchAll({type:'window'});
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (existing) {
      try {
        await existing.focus();
        if (!type || await tellClient(existing,type)) return;
      } catch { /* The app was closed between enumeration and focus. */ }
    }
    return self.clients.openWindow(route);
  })());
});
