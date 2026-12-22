// 인터넷이 없어도 녹음할 수 있게 앱 파일을 보관한다. 연결되어 있으면 항상 최신 파일을 쓴다.
const CACHE = 'meeting-recorder-v3';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'lib.js', 'db.js', 'recorder.js', 'gemini.js', 'pdf.js', 'pcm-worklet.js', 'encoder-worker.js',
  'resampler.js', 'vendor/lame.min.js', 'vendor/pdf-lib.esm.min.js', 'vendor/fontkit.umd.min.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-180.png',
  'fonts/Pretendard-Medium.subset.woff2', 'fonts/Pretendard-SemiBold.subset.woff2',
  'fonts/MinutesSans-Medium.ttf', 'fonts/MinutesSans-SemiBold.ttf'];

self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const old = (await caches.keys()).filter((k) => k.startsWith('meeting-recorder-') && k !== CACHE);
  await Promise.all(old.map((k) => caches.delete(k)));
  await self.clients.claim();
})()));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const fresh = await fetch(e.request);
      if (fresh.status === 200) await cache.put(e.request, fresh.clone());
      return fresh;
    } catch (err) {
      const cached = await cache.match(e.request, { ignoreSearch: true });
      if (cached) return cached;
      throw err;
    }
  })());
});
