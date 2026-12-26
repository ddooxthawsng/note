const CACHE_VERSION = '__SW_VERSION__'
const CACHE_PREFIX = 'tool-offline-'
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION
const FALLBACK_SHELL = ['/', '/index.html', '/tool.svg', '/manifest.webmanifest']

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      let assets = FALLBACK_SHELL
      try {
        const res = await fetch('/offline-manifest.json', { cache: 'no-store' })
        if (res.ok) {
          const manifest = await res.json()
          if (Array.isArray(manifest.assets) && manifest.assets.length > 0) {
            assets = manifest.assets
          }
        }
      } catch {
        // Fallback to minimal shell list if manifest is unreachable
      }

      const cache = await caches.open(CACHE_NAME)
      await Promise.allSettled(assets.map((url) => cache.add(url)))
      await self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      )
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname === '/sw.js' ||
    url.pathname === '/offline-manifest.json' ||
    url.pathname === '/tool-build-agent.mjs' ||
    url.pathname.startsWith('/extensions/') ||
    url.pathname.startsWith('/skills/')
  ) {
    return
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const networkRes = await fetch(request)
          if (networkRes.ok) {
            const cache = await caches.open(CACHE_NAME)
            void cache.put('/index.html', networkRes.clone())
          }
          return networkRes
        } catch {
          const cache = await caches.open(CACHE_NAME)
          return (
            (await cache.match('/index.html')) ||
            (await cache.match('/')) ||
            new Response('Offline — please reconnect once to cache the app.', {
              status: 503,
              statusText: 'Service Unavailable',
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            })
          )
        }
      })(),
    )
    return
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME)
      const cached = await cache.match(request)
      if (cached) return cached

      const networkRes = await fetch(request)
      if (networkRes.ok) {
        void cache.put(request, networkRes.clone())
      }
      return networkRes
    })(),
  )
})
