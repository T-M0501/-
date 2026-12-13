// オフラインで遊べるようにするための仕組み（サービスワーカー）
// ・ファイルを変えたら VERSION の数字を1つ上げる
// ・新しい js/css ファイルを足したら CORE にも足す（テストで確認している）
const VERSION = 1;
const CACHE = 'conveyor-v' + VERSION;
const CORE = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/style.css',
  'js/main.js',
  'js/config.js',
  'js/logic.js',
  'js/rng.js',
  'js/render.js',
  'js/input.js',
  'js/assets.js',
  'js/audio.js',
  'js/storage.js',
  'assets/icons/icon-192.png',
  'assets/icons/icon-512.png',
  'assets/icons/icon-maskable-512.png',
  'assets/icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('conveyor-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// まずネットから取り、つながらないときは保存してある物を使う。
// （画像や音を後から足しても、ネットにつながればすぐ反映される）
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || Response.error()))
  );
});
