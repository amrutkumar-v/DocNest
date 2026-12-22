// DocNest service worker.
//
// Stores the application itself (HTML shell, scripts, styles) so it opens
// without a connection. It never stores documents, search results or anything
// else from the account: every request to another origin, which includes all of
// Supabase, passes straight through and is not even looked at.

const CACHE = 'docnest-app-__BUILD__'
const SHELL = '/index.html'

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add(new Request(SHELL, { cache: 'reload' }))))
})

// Runs once no tab uses the previous version, so its files are safe to drop.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((name) => name.startsWith('docnest-') && name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return

  if (request.mode === 'navigate') {
    // Newest version first; the stored shell only when there is no network.
    event.respondWith(fetch(request).catch(() => caches.match(SHELL).then((shell) => shell ?? Response.error())))
    return
  }

  // File names under /assets/ contain a hash of their contents and never change.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then((stored) => stored ?? fetch(request).then((response) => {
        if (response.ok && response.type === 'basic') {
          const copy = response.clone()
          event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)))
        }
        return response
      })),
    )
  }
})
