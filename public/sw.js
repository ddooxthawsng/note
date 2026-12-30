const CACHE_VERSION = '__SW_VERSION__'
const SHELL_PREFIX = 'tool-shell-'
const SHELL_CACHE_NAME = SHELL_PREFIX + CACHE_VERSION
const IMMUTABLE_ASSETS_PREFIX = 'tool-immutable-assets-'
const IMMUTABLE_ASSETS_CACHE = IMMUTABLE_ASSETS_PREFIX + 'v2'
const FALLBACK_SHELL = ['/', '/index.html', '/faro.svg', '/tool.svg', '/manifest.webmanifest']
const STATIC_ASSET_EXT_RE = /\.(?:js|mjs|css|wasm|json|svg|png|jpg|jpeg|webp|woff2?|ico)$/i

function isCacheableStaticResponse(pathname, res) {
  if (!res || !res.ok || res.status !== 200) return false
  const ct = (res.headers.get('content-type') || '').toLowerCase()
  if (/\.(?:js|mjs)$/i.test(pathname)) {
    return ct.includes('javascript') || ct.includes('ecmascript')
  }
  if (/\.wasm$/i.test(pathname)) {
    return ct.includes('wasm')
  }
  if (/\.css$/i.test(pathname)) {
    return ct.includes('text/css')
  }
  if (pathname.startsWith('/assets/') && STATIC_ASSET_EXT_RE.test(pathname)) {
    return !ct.includes('text/html')
  }
  return true
}

function isHtmlFallbackForStaticAsset(pathname, res) {
  if (!res || !pathname.startsWith('/assets/')) return false
  if (!/\.(?:js|mjs|css|wasm)$/i.test(pathname)) return false
  const ct = (res.headers.get('content-type') || '').toLowerCase()
  return ct.includes('text/html')
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      let shellAssets = FALLBACK_SHELL
      try {
        const res = await fetch('/offline-manifest.json', { cache: 'no-store' })
        if (res.ok) {
          const manifest = await res.json()
          const list = Array.isArray(manifest.shellAssets) && manifest.shellAssets.length > 0
            ? manifest.shellAssets
            : Array.isArray(manifest.assets) && manifest.assets.length > 0
              ? manifest.assets
              : FALLBACK_SHELL
          shellAssets = list
        }
      } catch {
        // Fallback to minimal shell list if manifest is unreachable
      }

      const shellCache = await caches.open(SHELL_CACHE_NAME)
      const assetCache = await caches.open(IMMUTABLE_ASSETS_CACHE)
      const shellUrls = shellAssets.filter((u) => !u.startsWith('/assets/'))
      const hashedUrls = shellAssets.filter((u) => u.startsWith('/assets/'))

      await Promise.allSettled([
        ...shellUrls.map((url) => shellCache.add(url)),
        ...hashedUrls.map(async (url) => {
          const hit = await assetCache.match(url)
          if (hit && isCacheableStaticResponse(url, hit)) return
          if (hit) await assetCache.delete(url)
          const res = await fetch(url, { cache: 'no-cache' })
          if (isCacheableStaticResponse(url, res)) {
            await assetCache.put(url, res)
          }
        }),
      ])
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
          .filter(
            (key) =>
              ((key.startsWith(SHELL_PREFIX) || key.startsWith('tool-offline-')) && key !== SHELL_CACHE_NAME) ||
              (key.startsWith(IMMUTABLE_ASSETS_PREFIX) && key !== IMMUTABLE_ASSETS_CACHE),
          )
          .map((key) => caches.delete(key)),
      )
      // Prune orphaned immutable /assets/* entries no longer referenced by current manifest
      try {
        const res = await fetch('/offline-manifest.json', { cache: 'no-store' })
        if (res.ok) {
          const manifest = await res.json()
          const activeList = Array.isArray(manifest.allAssets) ? manifest.allAssets : manifest.assets
          if (Array.isArray(activeList) && activeList.length > 0) {
            const validPaths = new Set(activeList)
            const assetCache = await caches.open(IMMUTABLE_ASSETS_CACHE)
            const cachedReqs = await assetCache.keys()
            await Promise.all(
              cachedReqs
                .filter((req) => {
                  try {
                    return !validPaths.has(new URL(req.url).pathname)
                  } catch {
                    return false
                  }
                })
                .map((req) => assetCache.delete(req)),
            )
          }
        }
      } catch {
        // Keep existing immutable assets if offline during activation
      }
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
    url.pathname === '/install.ps1' ||
    url.pathname === '/install.sh' ||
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
          const networkRes = await fetch(request, { cache: 'no-cache' })
          if (networkRes.ok) {
            const cache = await caches.open(SHELL_CACHE_NAME)
            void cache.put('/index.html', networkRes.clone())
          }
          return networkRes
        } catch {
          const cache = await caches.open(SHELL_CACHE_NAME)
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

  const targetCacheName = url.pathname.startsWith('/assets/')
    ? IMMUTABLE_ASSETS_CACHE
    : SHELL_CACHE_NAME

  event.respondWith(
    (async () => {
      const cache = await caches.open(targetCacheName)
      const cached = await cache.match(request)
      if (cached) {
        if (isCacheableStaticResponse(url.pathname, cached)) {
          return cached
        }
        await cache.delete(request)
      }

      const networkRes = await fetch(request)
      if (isCacheableStaticResponse(url.pathname, networkRes)) {
        void cache.put(request, networkRes.clone())
        return networkRes
      }
      if (isHtmlFallbackForStaticAsset(url.pathname, networkRes)) {
        return new Response(`Missing static asset: ${url.pathname}`, {
          status: 404,
          statusText: 'Not Found',
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        })
      }
      return networkRes
    })(),
  )
})
