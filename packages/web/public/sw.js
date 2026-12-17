/* missy service worker — offline-first app shell on the MemoGarden platform
 * origin (client-platform spec §11.2). v4, rewritten for the one-origin
 * model: the app now lives at /apps/missy/ alongside sibling apps, so the
 * worker is PATH-SCOPED (registered at /apps/missy/sw.js, scope
 * /apps/missy/) and owns only its own caches.
 *
 * Scope facts (a path-scoped worker):
 * - Only ever sees fetch events for URLs under /apps/missy/ — the
 *   platform's own data paths (/mg, /auth, and the served REST inspector
 *   lane) live at the origin root and can never be intercepted by a
 *   correctly-scoped worker. /mg and /auth still sit in PASS_PREFIX as
 *   drift insurance: if this worker were ever (wrongly) registered above
 *   the app prefix, the data routes would still pass through untouched
 *   instead of being answered from a cache.
 * - The retired per-app backend's routes (its data proxy and health probe)
 *   no longer exist on this origin — nothing answers them, nothing passes
 *   them through. Access recovery has RETIRED entirely with the platform
 *   migration (spec §11.2, §13.1): the offline posture is plain cache +
 *   re-auth on reconnect, and re-auth is the app layer's job, never this
 *   worker's — no baked login URL, no synthetic redirect, no login-page
 *   poisoning guard.
 *
 * Durable invariants:
 * - PASS answers always hit the network untouched — they ARE the data, or
 *   the deploy-fresh manifest; cached answers would be lies (a cached
 *   precache-manifest would defeat build-hash installs).
 * - Install fetches the build's precache-manifest.json (no-store) and
 *   precaches every listed asset through Promise.allSettled — one missing
 *   icon must not kill the shell. Static FALLBACK_SHELL covers a
 *   manifest-less first boot.
 * - Navigations race the cached shell against the network (NAV_RACE_MS
 *   300): the shell paints fast on flaky/offline cold starts, fresh deploys
 *   still win when the network answers quickly, and the background
 *   continuation refreshes the cached shell. A non-OK network answer
 *   (tunnel 502/503 mid-deploy) NEVER wins the race or the network-first
 *   path while a valid cached shell exists — the cached app beats an error
 *   page.
 * - THE CACHE GUARD: a response enters a cache only if it is clean —
 *   res.ok && type 'basic' && !redirected — and only for GET requests.
 *   Redirected / opaque / cross-origin / error responses are returned to
 *   the page but NEVER cached (caching a login or error page once would
 *   serve it offline forever), and a HEAD cache.put() would throw and
 *   surface as a synthetic 504. Every cache write funnels through
 *   cachePut().
 * - Static assets (content-hashed assets/, icons, manifest) are cache-first
 *   with a guarded background refresh into the RUNTIME cache, matched FIRST
 *   so a refreshed copy wins over the install-day precache.
 * - One origin hosts several apps sharing one CacheStorage: this worker
 *   manages ONLY `missy-*` caches. activate() deletes cache names that
 *   start with `missy-` and are not the current pair (which also clears
 *   the legacy root-worker's missy-shell-v3 / missy-runtime-v3) and never
 *   touches another app's or the platform's caches. All cache reads and
 *   writes name their cache explicitly — no unscoped caches.match(req), no
 *   "delete everything that isn't mine".
 *
 * BASE below must equal APP_BASE in src/lib/base.ts — this file ships
 * unbundled and cannot import it; test/sw.test.ts asserts the two agree.
 *
 * The build appends `// build: <hash12>` of precache-manifest.json below —
 * byte-different worker on every content change → guaranteed re-install and
 * re-precache of the new hashed chunks. Bump VERSION when the shell strategy
 * or manifest shape changes so installed profiles clear old caches.
 */
const BASE = '/apps/missy/' // keep in sync with APP_BASE (src/lib/base.ts)
const VERSION = 'v6' // v6: sidebar column fix — desktop two-pane list stacks its header above the conversation list
const SHELL_CACHE = `missy-shell-${VERSION}`
const RUNTIME_CACHE = `missy-runtime-${VERSION}`
const SHELL_URL = BASE

/** Network-only, never cached. `${BASE}precache-manifest.json` is the
 *  deploy-fresh shipping list; /mg and /auth are the platform's own paths —
 *  unreachable from this scope by construction, kept here as drift insurance
 *  (see the scope facts above). */
const PASS_EXACT = new Set([`${BASE}precache-manifest.json`])
const PASS_PREFIX = ['/mg', '/auth']

/** Static fallback when the precache manifest can't be fetched (first boot on
 *  a dead network). The real bundle rides the manifest on every normal boot. */
const FALLBACK_SHELL = [
  SHELL_URL,
  `${BASE}manifest.webmanifest`,
  `${BASE}icons/icon-192.png`,
  `${BASE}icons/icon-512.png`,
  `${BASE}icons/maskable-192.png`,
  `${BASE}icons/maskable-512.png`,
]

const NAV_RACE_MS = 300

self.addEventListener('install', (event) => {
  event.waitUntil(precacheShell().then(() => self.skipWaiting()))
})

/** Manifest-driven precache (static fallback when unfetchable); every asset
 *  settles independently — partial precache beats a poisoned or empty shell. */
async function precacheShell() {
  const cache = await caches.open(SHELL_CACHE)
  let urls = FALLBACK_SHELL
  try {
    const res = await fetch(`${BASE}precache-manifest.json`, { cache: 'no-store' })
    if (res.ok) {
      const body = await res.json()
      if (Array.isArray(body && body.urls) && body.urls.length > 0) urls = body.urls
    }
  } catch {
    /* manifest unreachable — FALLBACK_SHELL below */
  }
  await Promise.allSettled(
    urls.map(async (u) => {
      try {
        const res = await fetch(u, { cache: 'no-store' })
        await cachePut(cache, new Request(u), res)
      } catch {
        /* asset skipped — cacheFirst fetches it on demand */
      }
    }),
  )
}

/** One-origin hygiene: clear THIS app's stale caches (the missy- prefix —
 *  including the legacy root-worker's v3 pair) and nothing else; sibling
 *  apps and the platform share this CacheStorage. */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('missy-') && k !== SHELL_CACHE && k !== RUNTIME_CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET' && req.method !== 'HEAD') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  if (PASS_EXACT.has(url.pathname) || PASS_PREFIX.some((p) => url.pathname.startsWith(p))) return
  if (req.mode === 'navigate') {
    if (event.passThroughOnException) event.passThroughOnException()
    event.respondWith(navigationRace(req))
    return
  }
  if (
    url.pathname.startsWith(`${BASE}assets/`) ||
    url.pathname.startsWith(`${BASE}icons/`) ||
    url.pathname === `${BASE}manifest.webmanifest` ||
    url.pathname.endsWith('.svg')
  ) {
    event.respondWith(cacheFirst(req))
  }
  // anything else falls through to the network
})

/** THE CACHE GUARD — cacheable only if it is a successful, same-origin
 *  ('basic'), un-redirected answer. Anything else (redirects, opaque or
 *  cross-origin responses, errors) is returned to the page but never
 *  cached. */
function isCacheable(res) {
  return res.ok && res.type === 'basic' && !res.redirected
}

/** The only path a response takes into a cache — every cache write in this
 *  file funnels through here. GET only: a HEAD cache.put() throws (request/
 *  response method mismatch) and would surface as a synthetic 504. */
async function cachePut(cache, request, res) {
  if (request.method !== 'GET' || !isCacheable(res)) return
  await cache.put(request, res)
}

/** Cached shell vs network, 300ms: snappy offline/flaky cold starts without
 *  hiding fresh deploys. The network continuation refreshes the shell in the
 *  background even when the cached paint wins; a dead platform session is
 *  invisible here — the app layer re-auths on reconnect (spec §11.2). */
async function navigationRace(req) {
  const cached = await caches.match(SHELL_URL, { cacheName: SHELL_CACHE })
  if (!cached) return networkFirstNavigation(req)

  // Navigations are always GET. A non-OK answer (deploy 502/503 or any
  // platform error — including the platform's JSON 404 for extension-less
  // deep links before their SW fallback) is no better than the cached shell —
  // lose the race so the cached app paints instead.
  const network = fetch(req)
    .then(async (res) => {
      if (!res.ok) return null
      await cachePut(await caches.open(SHELL_CACHE), req, res.clone())
      return { res }
    })
    .catch(() => null)

  const winner = await Promise.race([network, new Promise((r) => setTimeout(r, NAV_RACE_MS)).then(() => 'timeout')])
  if (winner === 'timeout' || winner === null) return cached
  return winner.res
}

/** No cached shell (first install mid-flight): network-first. Only a 200
 *  wins; a non-OK answer (tunnel 502/503 mid-deploy) falls through to the
 *  cached shell / the 503 instead of being painted. */
async function networkFirstNavigation(req) {
  let fresh = null
  try {
    fresh = await fetch(req)
  } catch {
    fresh = null
  }
  if (fresh && fresh.ok) {
    await cachePut(await caches.open(SHELL_CACHE), req, fresh.clone())
    return fresh
  }
  const cached = await caches.match(SHELL_URL, { cacheName: SHELL_CACHE })
  if (cached) return cached
  return new Response('missy is offline and has no cached shell', {
    status: 503,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  })
}

/** Cache-first with guarded background refresh; RUNTIME cache matched first
 *  so a refreshed copy beats an aging precache entry (which lives in the
 *  SHELL cache — both looked up by explicit name, never unscoped). */
async function cacheFirst(req) {
  const runtime = await caches.open(RUNTIME_CACHE)
  const cached = (await runtime.match(req)) ?? (await caches.match(req, { cacheName: SHELL_CACHE }))
  if (cached) {
    fetch(req)
      .then(async (res) => {
        await cachePut(runtime, req, res)
      })
      .catch(() => {})
    return cached
  }
  try {
    const res = await fetch(req)
    await cachePut(runtime, req, res.clone())
    return res
  } catch {
    return new Response('', { status: 504 })
  }
}

// build: stamped by the missy-sw-build-hash vite plugin with the manifest hash
