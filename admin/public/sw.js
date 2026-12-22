/*
 * Ceylon Rent A Cars admin — shows the employee notifications sent by the server (staff-alerts),
 * even when the admin is closed, and opens the right page when one is tapped.
 * It caches nothing: the admin always loads fresh.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let m = {};
  try { m = event.data ? event.data.json() : {}; } catch { m = { title: 'Ceylon Rent A Cars', body: event.data ? event.data.text() : '' }; }
  event.waitUntil((async () => {
    await self.registration.showNotification(m.title || 'Ceylon Rent A Cars', {
      body: m.body || '',
      icon: '/brand/icon-192.png',
      badge: '/brand/icon-192.png',
      tag: m.tag || undefined,
      renotify: !!m.tag,
      data: { url: m.url || '/notifications', id: m.id },
    });
    // an open admin refreshes its bell
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    open.forEach((c) => c.postMessage({ type: 'staff-alert', id: m.id }));
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/notifications', self.location.origin).href;
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const here = open.find((c) => new URL(c.url).origin === self.location.origin);
    if (here) { await here.focus(); return here.navigate ? here.navigate(url) : undefined; }
    return self.clients.openWindow(url);
  })());
});
