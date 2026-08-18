const CACHE = 'kt-shell-v22';
const ASSETS = ['/', '/index.html', '/login.html', '/register.html', '/styles.css', '/glass.css', '/auth.css', '/auth.js', '/responsive-nav.css', '/phase2.css', '/phase3.css', '/phase4.css', '/phase5.css', '/phase6.css', '/phase7.css', '/phase8.css', '/phase10.css', '/phase11.css', '/phase12.css', '/phase13.css', '/phase14.css', '/phase15.css', '/phase16.css', '/phase17.css', '/phase18.css', '/phase19.css', '/phase20.css', '/phase21.css', '/tutorial-fix.css', '/app.js', '/feature-suite.js', '/collaboration-suite.js', '/tutorial.js', '/document-suite.js', '/document-input.js', '/manifest.json', '/icon.svg'];
self.addEventListener('install', event => { event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS))); self.skipWaiting(); });
self.addEventListener('activate', event => { event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  if (new URL(event.request.url).pathname.startsWith('/api/')) return;
  event.respondWith(
    caches.match(event.request).then(cached => cached || fetch(event.request).then(response => {
      const copy = response.clone();
      caches.open(CACHE).then(cache => cache.put(event.request, copy));
      return response;
    }).catch(() => caches.match('/index.html')))
  );
});
self.addEventListener('push', event => { let data = {}; try { data = event.data ? event.data.json() : {}; } catch(error) { data = {title:'Knowledge Tree', body:'A learning review is ready.'}; } const title = data.title || 'Knowledge Tree review'; const options = {body:data.body || 'A knowledge branch is ready for review.', icon:'/icon.svg', badge:'/icon.svg', tag:data.tag || 'kt-review', data:{url:data.url || '/?view=review'}, actions:[{action:'review',title:'Review now'}]}; event.waitUntil(self.registration.showNotification(title, options)); });
self.addEventListener('notificationclick', event => { event.notification.close(); const target = event.notification.data?.url || '/?view=review'; event.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(openWindows => { const existing = openWindows.find(client => 'focus' in client); if(existing) { existing.navigate(target); return existing.focus(); } return clients.openWindow(target); })); });
