/* 야토 트립 — 오프라인 실행용 서비스 워커
   · 화면(HTML)·core.js 요청은 network-first: 온라인일 때 항상 최신본을 먼저 받아옵니다.
   · 아이콘·매니페스트·기타 정적 파일은 cache-first + 백그라운드 갱신. */
const CACHE = 'yato-trip-v2';
const ASSETS = [
  './',
  './index.html',
  './core.js',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE)
      .then(function (c) { return c.addAll(ASSETS); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.filter(function (k) { return k !== CACHE; })
          .map(function (k) { return caches.delete(k); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

function isHTMLRequest(req) {
  if (req.mode === 'navigate') return true;
  const accept = req.headers.get('accept') || '';
  return accept.indexOf('text/html') > -1;
}

function offlineFallback(req, cache) {
  return (req.mode === 'navigate'
    ? cache.match('./index.html', { ignoreSearch: true })
    : Promise.resolve(null)
  ).then(function (shell) {
    if (shell) return shell;
    return new Response('오프라인 상태예요.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  });
}

/* 앱 로직(core.js)도 최신본 우선 — 고친 로직이 다음 실행에 바로 적용된다 */
function isAppScript(req) {
  try { return /\/core\.js$/.test(new URL(req.url).pathname); } catch (err) { return false; }
}

/* 최신 화면 우선: 네트워크 → 실패하면 캐시 */
async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(req, { cache: 'no-store' });
    if (res && res.ok) {
      try { await cache.put(req, res.clone()); } catch (err) { /* 저장 실패해도 화면은 최신으로 */ }
      return res;
    }
    const hit = await cache.match(req, { ignoreSearch: true });
    return hit || res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    return offlineFallback(req, cache);
  }
}

/* 정적 자원: 캐시 우선 + 백그라운드 갱신 */
async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req, { ignoreSearch: true });
  const net = fetch(req).then(function (res) {
    if (res && res.ok) {
      cache.put(req, res.clone()).catch(function () {});
    }
    return res;
  }).catch(function () { return null; });

  if (hit) return hit;

  const res = await net;
  if (res) return res;
  return offlineFallback(req, cache);
}

self.addEventListener('fetch', function (e) {
  const req = e.request;
  if (req.method !== 'GET') return;
  let same;
  try { same = new URL(req.url).origin === self.location.origin; } catch (err) { return; }
  if (!same) return;

  e.respondWith(isHTMLRequest(req) || isAppScript(req) ? networkFirst(req) : cacheFirst(req));
});
