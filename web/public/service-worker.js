/* Web Push receiver. Notifications are delivered here whether the page is open or closed. */
self.addEventListener('push', (event) => {
  let message = {};
  try {
    message = event.data ? event.data.json() : {};
  } catch {
    message = { title: 'Simulation Routine', body: event.data?.text() ?? '' };
  }

  event.waitUntil(self.registration.showNotification(message.title || 'Simulation Routine', {
    body: message.body || 'It is time to start your next block.',
    icon: '/icon.svg',
    badge: '/icon.svg',
    tag: message.tag || 'task-reminder',
    data: { url: message.url || '/#/day' },
    renotify: false,
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const destination = new URL(event.notification.data?.url || '/#/day', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin === self.location.origin) {
        await client.navigate(destination);
        return client.focus();
      }
    }
    return self.clients.openWindow(destination);
  })());
});
