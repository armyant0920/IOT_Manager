// 極簡 service worker：讓網站可安裝到主畫面，並在伺服器暫時連不上時仍能開啟外殼。
// API 與即時連線一律不快取——裝置狀態必須是即時的。
const CACHE = 'iot-shell-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add('/')).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    // 頁面：優先用網路（拿到最新版），連不上才用快取的外殼。
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          void caches.open(CACHE).then((cache) => cache.put('/', copy));
          return res;
        })
        .catch(() => caches.match('/').then((res) => res ?? Response.error())),
    );
    return;
  }

  // 靜態檔：檔名帶雜湊，內容不會變，快取優先。
  event.respondWith(
    caches.match(request).then(
      (hit) =>
        hit ??
        fetch(request).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            void caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return res;
        }),
    ),
  );
});

// ---------- 系統通知 ----------
self.addEventListener('push', (event) => {
  let data = { title: 'IOT Manager', body: '' };
  try {
    data = { ...data, ...event.data.json() };
  } catch {
    // 內容不是 JSON 時用預設標題。
  }
  event.waitUntil(self.registration.showNotification(data.title, { body: data.body, icon: '/icon-192.png', badge: '/icon-192.png', tag: 'iot-manager' }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((windows) => {
      const open = windows.find((w) => 'focus' in w);
      return open ? open.focus().then((w) => w.navigate('/notifications')) : self.clients.openWindow('/notifications');
    }),
  );
});
