/* global self, caches, fetch, URL, Response */
/* Only the public app shell and immutable assets enter Cache Storage.
 * Private API data and the outbox live in the account-scoped IndexedDB store. */
// Keep previous working assets across deployments. A cached HTML page is
// promoted only after every script and stylesheet it references is available.
const SHELL = 'samgad-shell-v4';
const pages = new Set(['/', '/login', '/deputies', '/deputies/login']);
const publicFiles = new Set(['/icon.svg', '/manifest.webmanifest', '/deputies/manifest.webmanifest', '/brand/605-art.jpg', '/brand/605-icon-180.png', '/brand/605-icon-192.png', '/brand/605-icon-512.png']);
const staticPath = path => path.startsWith('/_next/static/');
const staging = new Map();

function fetchSoon(input, options, timeout = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  return fetch(input, {...options, signal: controller.signal}).finally(() => clearTimeout(timer));
}
async function storeAsset(cache, url) {
  if (await cache.match(url)) return;
  const response = await fetchSoon(url, { cache: 'reload', credentials: 'omit', redirect: 'error' });
  if (!response.ok) throw Error('asset unavailable');
  const type = response.headers.get('content-type') || '';
  if (type.includes('text/html')) throw Error('unexpected HTML');
  await cache.put(url, response);
}
function publishShell(path, response) {
  if (staging.has(path)) return staging.get(path);
  const work = (async () => {
    const candidate = response || await fetchSoon(path, { cache: 'reload', credentials: 'omit', redirect: 'error' });
    if (!candidate.ok || candidate.redirected || !candidate.headers.get('content-type')?.includes('text/html')) return false;
    const html = await candidate.clone().text();
    const assets = [...new Set( Array.from(html.matchAll(/(?:src|href)="(\/_next\/static\/[^"<>]+)"/g), match => match[1].replaceAll('&amp;', '&')) )];
    // Authentication walls, server error pages and non-app HTML cannot replace the shell.
    if (!assets.some(asset => asset.includes('.js'))) return false;
    const cache = await caches.open(SHELL);
    await Promise.all(assets.map(asset => storeAsset(cache, asset)));
    await cache.put(path, candidate);
    return true;
  })().catch(() => false).finally(() => staging.delete(path));
  staging.set(path, work);
  return work;
}
self.addEventListener('install', event => {
  // One optional route/icon failing must not prevent activation or invalidate
  // an existing installation. Prior working pages remain until replaced.
  event.waitUntil(self.skipWaiting());
});
self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener('fetch', event => {
  const req = event.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (req.mode === 'navigate' && pages.has(url.pathname)) {
    const previous = caches.open(SHELL).then(cache => cache.match(url.pathname)).catch(() => undefined);
    const fresh = previous.then(old => fetchSoon(req, undefined, old ? 3500 : 12000));
    event.waitUntil(fresh.then(response => {
      if (response.ok && !response.redirected) return publishShell(url.pathname, response.clone());
    }).catch(() => undefined));
    event.respondWith(fresh.then(async response => {
      if (response.status >= 500) return (await previous) || response;
      return response;
    }).catch(async () => (await previous) || Response.error()));
    return;
  }
  if (staticPath(url.pathname) || publicFiles.has(url.pathname)) {
    const lookup = caches.open(SHELL).then(cache => cache.match(req)).catch(() => undefined);
    const response = lookup.then(cached => cached || fetch(req));
    event.waitUntil(response.then(async result => {
      if (!result.ok || result.redirected || result.headers.get('content-type')?.includes('text/html')) return;
      const copy = result.clone();
      if (!await lookup) await (await caches.open(SHELL)).put(req, copy);
    }).catch(() => undefined));
    event.respondWith(response);
  }
});
self.addEventListener('message', event => {
  if (event.data?.type !== 'PRECACHE') return;
  const path = typeof event.data.path === 'string' && pages.has(event.data.path) ? event.data.path : '/';
  const alternate = path === '/' ? '/deputies' : path === '/deputies' ? '/' : undefined;
  const prewarm = publishShell(path).then(ok => event.ports[0]?.postMessage({ ok }));
  event.waitUntil(Promise.all([prewarm, alternate ? publishShell(alternate) : undefined]));
});

// An empty authenticated Web Push wakes this worker. Event details are fetched
// using this device's current authenticated session, never embedded in a token.
self.addEventListener('push',event=>{
 event.waitUntil((async()=>{
  try{
   const response=await fetch('/api/push/events',{credentials:'same-origin',cache:'no-store'});
   if(!response.ok)throw Error('session');
   const rows=await response.json();
   if(!rows.length)return self.registration.showNotification('המחץ',{body:'יש עדכון באפליקציה',icon:'/brand/605-icon-192.png',data:{url:'/deputies'}});
   for(const row of rows)await self.registration.showNotification(row.title,{body:row.body,tag:row.tag||row.id,icon:'/brand/605-icon-192.png',data:{url:row.url}});
   await fetch('/api/push/events',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids:rows.map(r=>r.id)})});
  }catch{await self.registration.showNotification('המחץ',{body:'פתח את האפליקציה כדי לראות עדכונים',icon:'/brand/605-icon-192.png',data:{url:'/deputies'}});}
 })());
});
self.addEventListener('notificationclick',event=>{event.notification.close();const target=new URL(event.notification.data?.url||'/deputies',self.location.origin);if(target.origin!==self.location.origin)return;event.waitUntil(self.clients.openWindow(target.href));});
