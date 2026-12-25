// 只负责收推送：每晚 9 点的记账提醒和每周 / 每月总结。不做离线缓存，免得用户看到旧版本。

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  // 锁屏不显示财务、行程或健康内容，只打开本应用内的路由。
  let target = self.registration.scope;
  try {
    const url = new URL(event.data.json().url || './', target);
    if (url.href.startsWith(target)) target = url.href;
  } catch { /* 无效载荷只打开首页 */ }
  event.waitUntil(self.registration.showNotification('账本', {
    body: '你有一条提醒，请解锁查看。', icon: 'icon-180.png', badge: 'icon-180.png', data: { url: target },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const candidate = new URL(event.notification.data?.url || './', self.registration.scope).href;
  const url = candidate.startsWith(self.registration.scope) ? candidate : self.registration.scope;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (w.url.startsWith(self.registration.scope)) { await w.navigate(url).catch(() => {}); return w.focus(); }
    }
    return self.clients.openWindow(url);
  })());
});
