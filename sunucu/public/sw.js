// Uygulama dosyalarını önbelleğe alır: internet yokken de açılır ve internetsiz kod çalışır.
const ONBELLEK = 'tahta-anahtari-v4';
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

// Ders hatırlatma bildirimleri
self.addEventListener('push', e => {
  let v = {};
  try { v = e.data ? e.data.json() : {}; } catch { v = { metin: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(v.baslik || 'Tahta Anahtarı', {
    body: v.metin || '', tag: v.etiket || undefined, renotify: !!v.etiket, icon: '/ikon-192.png', badge: '/ikon-192.png',
    data: { url: v.url || '/' }
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const hedef = new URL(e.notification.data?.url || '/', location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(liste => {
    const acik = liste.find(c => new URL(c.url).origin === location.origin);
    if (acik) return acik.focus();
    return self.clients.openWindow(hedef);
  }));
});
