// Never cache a signed-in page, an API response or a chat history.
const CACHE = 'wasd-offline-online-v1';

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.add('/offline.html')));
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
  if (event.request.mode !== 'navigate' || new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(fetch(event.request).catch(() => caches.match('/offline.html')));
});

self.addEventListener('push', event => {
  const lang = self.navigator.language || 'zh';
  const body = /^en/i.test(lang) ? 'Someone is looking for a teammate. Open WASD to check.' :
    /^zh-(TW|HK|Hant)/i.test(lang) ? '有玩家正在找隊友，回到 WASD 查看配對機會。' :
      '有玩家正在找队友，回到 WASD 查看匹配机会。';
  event.waitUntil(self.registration.showNotification('WASD', {
    body,
    tag: 'wasd-duo',
    icon: '/wasd-192.png',
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({type:'window'});
    const existing = windows.find(client=>new URL(client.url).origin===self.location.origin);
    if(!existing)return self.clients.openWindow('/#/home');
    await existing.focus();
    existing.postMessage({type:'wasd-open-match'});
  })());
});
