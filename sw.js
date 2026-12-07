// オフラインでも動くように、アプリのファイルをキャッシュする。
// ファイルを更新して公開するときは VERSION を上げること。
const VERSION = 'v11';
const CACHE = 'pb-rotation-' + VERSION;
const FILES = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './scheduler.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  // ブラウザのHTTPキャッシュ（GitHub Pagesは最大10分）を通さず、必ずサーバーから取得する
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// ネットにつながれば最新を取り、つながらなければキャッシュを使う
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const sameOrigin = new URL(e.request.url).origin === location.origin;
  // 自分のファイルは毎回サーバーに更新を確認する（古いHTTPキャッシュを使わない）
  const req = sameOrigin ? new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }) : e.request;
  e.respondWith(
    fetch(req)
      .then((res) => {
        // ページを開く通信でリダイレクトされた応答はそのまま返せないので、転送先へ案内し直す
        if (res.redirected && e.request.mode === 'navigate') return Response.redirect(res.url, 302);
        if (res.ok && sameOrigin) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
