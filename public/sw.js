// Service worker — LcA-ERP
// Cache seguro: só app shell/estáticos. API e dados de empresa NUNCA são cacheados.
var CACHE = 'lca-erp-v1';
var SHELL = ['/offline.html', '/manifest.webmanifest', '/pwa/icon-192.png', '/pwa/icon-512.png'];

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (chaves) {
    return Promise.all(chaves.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (event) {
  var url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  // API/sessão/dados: rede sempre, sem cache.
  if (url.pathname.indexOf('/api/') === 0) return;
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(function () { return caches.match('/offline.html'); }));
    return;
  }
  if (/\.(js|css|png|jpg|jpeg|svg|ico|webmanifest)$/.test(url.pathname)) {
    event.respondWith(caches.open(CACHE).then(function (cache) {
      return cache.match(event.request).then(function (guardado) {
        var rede = fetch(event.request).then(function (resposta) {
          if (resposta && resposta.ok) cache.put(event.request, resposta.clone());
          return resposta;
        }).catch(function () { return guardado; });
        return guardado || rede;
      });
    }));
  }
});
