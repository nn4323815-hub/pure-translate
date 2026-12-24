const SHELL_CACHE = 'pure-translate-offline-shell-v6';
const DATA_CACHE = 'pure-translate-offline-data-v2';
const OCR_CACHE = 'pure-translate-offline-ocr-v1';

// Core files required for instant offline launch on flaky mobile networks.
const CORE_SHELL = [
  './',
  './index.html',
  './styles.css',
  './offline-engine.js',
  './ocr.js',
  './app.js',
  './manifest.json',
];

const ICON_ASSETS = [
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png',
];

async function cacheOneWithRetry(cache, url, retries = 1) {
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (res.ok) {
        await cache.put(url, res);
        return true;
      }
    } catch {
      if (i < retries) {
        await new Promise((r) => setTimeout(r, 350));
      }
    }
  }
  return false;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(async (cache) => {
      // Cache each core asset independently with retry so one flaky TLS reset doesn't abort install.
      await Promise.all(CORE_SHELL.map((u) => cacheOneWithRetry(cache, u, 2)));
      // Icons are best-effort and shouldn't block offline shell activation.
      await Promise.all(ICON_ASSETS.map((u) => cacheOneWithRetry(cache, u, 1)));
      // Ensure the root entry is always resolvable.
      const hasIndex = await cache.match('./index.html');
      if (hasIndex && !(await cache.match('./'))) {
        await cache.put('./', hasIndex.clone());
      }
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== SHELL_CACHE && k !== DATA_CACHE && k !== OCR_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.includes('/data/')) {
    event.respondWith(
      caches.open(DATA_CACHE).then(async (cache) => {
        const cached = await cache.match(request, { ignoreSearch: true });
        if (cached) return cached;
        return fetch(request);
      })
    );
    return;
  }

  if (url.pathname.includes('/ocr/')) {
    event.respondWith(
      caches.open(OCR_CACHE).then(async (cache) => {
        const cached = await cache.match(request, { ignoreSearch: true });
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone());
        return response;
      })
    );
    return;
  }

  // Always serve cached HTML immediately for navigations so blocked/flaky networks never cause a black TLS error screen.
  if (request.mode === 'navigate') {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const cached =
          (await cache.match(request, { ignoreSearch: true })) ||
          (await cache.match('./index.html', { ignoreSearch: true })) ||
          (await cache.match('./', { ignoreSearch: true }));

        if (cached) {
          // Silently try updating in the background; never block or fail the page open.
          fetch(request)
            .then((response) => {
              if (response.ok) {
                cache.put('./index.html', response.clone());
                cache.put('./', response);
              }
            })
            .catch(() => {});
          return cached;
        }

        try {
          const response = await fetch(request);
          if (response.ok) {
            cache.put('./index.html', response.clone());
            cache.put('./', response.clone());
          }
          return response;
        } catch {
          return new Response(
            '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>净译</title><body style="font-family:-apple-system,sans-serif;padding:48px 24px;text-align:center;background:#F7F6F2;color:#18191C"><h2 style="margin:0 0 12px">首次加载需要联网</h2><p style="color:#525864;font-size:15px;line-height:1.6">当前网络无法连接服务器，请切换 Wi-Fi 或稍后重试一次，完成离线缓存后即可断网秒开。</p></body></html>',
            { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
          );
        }
      })
    );
    return;
  }

  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    })
  );
});
