// 阅读器 Service Worker
// - app shell：预缓存，离线可打开
// - 页面与前端资源：网络优先，改了文件刷新即生效；断网回退缓存
// - 章节 .md：读过的缓存起来；书页的「缓存整本」会把 100 回写入 chapters 缓存
// - 正文内容更新时同时改 VERSION 与 CHAPTER_CACHE 版本，避免旧章节缓存残留
// VERSION 只用于命名外壳缓存；前端资源已走网络优先，通常不需要手动递增。

const VERSION = '2026.12.22g';
const SHELL_CACHE = 'books-zh-shell-' + VERSION;
const CHAPTER_CACHE = 'books-zh-chapters-v2';

const SHELL_URLS = [
  './',
  './index.html',
  './vendor/ionic.css',
  './style.css',
  './host/dsh-base.css',
  './theme-ios.css',
  './host/dsh-final.css',
  './host/dsh-embed.js',
  './app.js',
  './vendor/capacitor.js',
  './lib/router.js',
  './lib/state.js',
  './lib/markdown.js',
  './lib/tts.js',
  './lib/tts-native.js',
  './lib/host-bridge.js',
  './lib/fetch-gz.js',
  './lib/public-notes.js',
  './lib/selection-bar.js',
  './lib/annotation-list.js',
  './lib/selection-menu.js',
  './lib/chapter-render.js',
  './data/library.json',
  './data/relations.json',
  './data/relations.json.gz',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      // 逐个预缓存：某个可选文件缺失（如移动端只带 .gz、Web 只带 .json）不应让整个 SW 安装失败
      .then((cache) => Promise.all(SHELL_URLS.map((u) =>
        cache.add(new Request(u, { cache: 'reload' })).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith('books-zh-') && key !== SHELL_CACHE && key !== CHAPTER_CACHE)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 页面导航：网络优先，断网时回退到缓存的壳
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(async () => {
          return (await caches.match(req)) ||
            (await caches.match('./index.html')) ||
            (await caches.match('./')) ||
            new Response('离线状态下没有找到页面', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
        })
    );
    return;
  }

  // 章节 Markdown：缓存优先（离线读）
  if (url.pathname.endsWith('.md')) {
    event.respondWith((async () => {
      const cache = await caches.open(CHAPTER_CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    })());
    return;
  }

  // 其它静态资源：网络优先（热更新），成功就顺手刷新缓存；断网回退缓存
  event.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    try {
      const res = await fetch(req.url, { cache: 'no-store' });
      if (res && res.ok) cache.put(req, res.clone());
      return res;
    } catch {
      const hit = (await cache.match(req, { ignoreSearch: true })) ||
        (await cache.match(req.url, { ignoreSearch: true }));
      if (hit) return hit;
      return new Response('离线状态下没有找到资源', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  })());
});
