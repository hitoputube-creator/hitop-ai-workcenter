/* Network-only worker: never caches settings, cards, credentials, or API responses. */
self.addEventListener('install', event => { self.skipWaiting(); });
self.addEventListener('activate', event => { event.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.mode !== 'navigate' || url.origin !== self.location.origin || !url.pathname.endsWith('/action-hub.html')) return;
  event.respondWith(fetch(event.request).catch(() => new Response('<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>하이탑자료실</title><body><h1>인터넷 연결이 필요합니다</h1><p>공유 링크를 받으려면 인터넷 연결 후 이 화면을 새로고침해 주세요.</p><button onclick="location.reload()">다시 시도</button></body></html>', {headers:{'Content-Type':'text/html; charset=utf-8'}, status:503})));
});
