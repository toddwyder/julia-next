// Lets the shopping list, and the installed app's start page, open with no signal. Everything is
// asked of the network first and kept; the kept copy answers when the network does not, or takes
// too long. Only same-origin GETs of the pages and files below are touched: never /api, never
// another origin, never the data of a page change inside the app.
const CACHE = 'julia-offline-v1';
const WAIT = 3000;
const PAGES = ['/', '/shopping'];
const FILES = /^\/(?:_next\/static\/|_next\/image$|assets\/|apothecary\/|icons\/|icon\d?\.png$|manifest\.webmanifest$)/;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
  await self.clients.claim();
})()));

const isPage = url => PAGES.includes(url.pathname);
const keeps = url => url.origin === self.location.origin && (isPage(url) || FILES.test(url.pathname));
// A page is kept once, whatever its query.
const keyOf = url => (isPage(url) ? url.origin + url.pathname : url.href);
const storable = response => response.ok && !response.redirected;

async function networkFirst(event, request, key) {
  const cache = await caches.open(CACHE);
  const fresh = fetch(request).then(response => {
    if (storable(response)) event.waitUntil(cache.put(key, response.clone()).catch(() => {}));
    return response;
  });
  event.waitUntil(fresh.catch(() => {}));
  const held = await cache.match(key, { ignoreVary: true });
  if (!held) return fresh;
  return Promise.race([
    fresh.then(response => (response.status >= 500 ? held : response), () => held),
    new Promise(resolve => setTimeout(() => resolve(held), WAIT)),
  ]);
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // Inside the app Next asks for a page's data at the page's own address; that is not the page.
  if (!keeps(url) || (isPage(url) && request.mode !== 'navigate')) return;
  event.respondWith(networkFirst(event, request, keyOf(url)));
});

async function keep(addresses) {
  const cache = await caches.open(CACHE);
  await Promise.all([...new Set(addresses)].map(async address => {
    const url = new URL(address, self.location.origin);
    if (!keeps(url)) return;
    const key = keyOf(url);
    if (!isPage(url) && await cache.match(key, { ignoreVary: true })) return;
    try {
      const response = await fetch(key);
      if (storable(response)) await cache.put(key, response);
    } catch {
      // No signal now; the next visit keeps it.
    }
  }));
}

self.addEventListener('message', event => {
  if (event.data?.type === 'keep') event.waitUntil(keep(event.data.urls));
});
