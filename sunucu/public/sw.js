// Uygulama dosyalarını önbelleğe alır: internet yokken de açılır ve internetsiz kod çalışır.
const ONBELLEK = 'tahta-anahtari-v3';
const DOSYALAR = ['/', '/app.js', '/stil.css', '/ikon.svg', '/manifest.webmanifest', '/lib/jsQR.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(ONBELLEK).then(c => c.addAll(DOSYALAR)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== ONBELLEK).map(x => caches.delete(x)))).then(() => self.clients.claim()));
});

// Önce ağ, olmazsa önbellek. API istekleri hiç önbelleğe alınmaz.
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/') || u.pathname === '/yonetim') return;
  const anahtar = e.request.mode === 'navigate' ? '/' : e.request;
  e.respondWith(
    fetch(e.request).then(r => {
      if (r.ok) { const kopya = r.clone(); caches.open(ONBELLEK).then(c => c.put(anahtar, kopya)); }
      return r;
    }).catch(() => caches.match(anahtar))
  );
});
