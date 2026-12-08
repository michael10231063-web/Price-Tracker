self.addEventListener('push', event => {
  const data = event.data?.json() || {};
  event.waitUntil(self.registration.showNotification(data.title || 'Pricewise', {
    body: data.body,
    icon: '/icons/icon-192.png',
    tag: data.tag,
    data: { url: data.url || '/?tab=alerts' },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const dest = new URL(event.notification.data.url, self.location.origin);
  const url = dest.origin === self.location.origin ? dest.href : self.location.origin;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin === self.location.origin && 'navigate' in client) {
        const target = await client.navigate(url);
        if (target) return target.focus();
      }
    }
    return self.clients.openWindow(url);
  })());
});
