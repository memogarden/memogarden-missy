/** Layer 1 statics: the precache plugin's pure helpers, the source service
 *  worker carrying the path-scoped offline-first machinery, and (when a
 *  build exists) the built dist artifacts. Adapted from artilab's
 *  sw-offline.test.ts — the REAL install/offline behavior is exercised by
 *  the Playwright E2E (scripts/e2e-offline.mjs). */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { collectPrecacheUrls, manifestHash } from '../precache-plugin.js'
import { APP_BASE } from '../src/lib/base.js'

// import.meta.dirname is the real filesystem dir even under vitest's jsdom
// environment (import.meta.url there is an http URL)
const here = join(import.meta.dirname)
const sw = readFileSync(join(here, '..', 'public', 'sw.js'), 'utf8')
const viteConfig = readFileSync(join(here, '..', 'vite.config.ts'), 'utf8')
const precachePlugin = readFileSync(join(here, '..', 'precache-plugin.ts'), 'utf8')

/** Non-comment source lines — where real code (and code-drift) lives. Used
 *  for assertions about call sites that comments would otherwise inflate. */
function codeLines(source: string): string[] {
  return source.split('\n').filter((l) => {
    const t = l.trim()
    return t !== '' && !t.startsWith('*') && !t.startsWith('/*') && !t.startsWith('//')
  })
}

describe('precache-plugin helpers', () => {
  const FIXTURE_FILES = [
    'index.html',
    join('assets', 'index-abc123.js'),
    join('assets', 'index-def456.css'),
    'sw.js',
    'precache-manifest.json',
    'manifest.webmanifest',
    join('icons', 'icon-192.png'),
    join('icons', 'maskable-512.png'),
    'some-stray.txt',
  ]

  it('anchors every precache URL under the configured base', () => {
    expect(collectPrecacheUrls(FIXTURE_FILES, APP_BASE)).toEqual([
      APP_BASE,
      `${APP_BASE}assets/index-abc123.js`,
      `${APP_BASE}assets/index-def456.css`,
      `${APP_BASE}icons/icon-192.png`,
      `${APP_BASE}icons/maskable-512.png`,
      `${APP_BASE}manifest.webmanifest`,
    ])
  })

  it('never lists the worker or the manifest itself', () => {
    expect(collectPrecacheUrls(['sw.js', 'precache-manifest.json', 'index.html'], APP_BASE)).toEqual([APP_BASE])
  })

  it('manifestHash is a stable 12-hex digest that moves with content', () => {
    const a = manifestHash(JSON.stringify({ urls: [APP_BASE] }))
    expect(a).toMatch(/^[0-9a-f]{12}$/)
    expect(a).toBe(manifestHash(JSON.stringify({ urls: [APP_BASE] })))
    expect(a).not.toBe(manifestHash(JSON.stringify({ urls: ['/other'] })))
  })
})

describe('public/sw.js — path-scoped offline-first machinery (v5)', () => {
  it('anchors BASE to APP_BASE — no drift between the worker and the app', () => {
    const declared = sw.match(/const BASE = '([^']+)'/)
    expect(declared).not.toBeNull()
    expect(declared?.[1]).toBe(APP_BASE)
    expect(sw).toContain("const VERSION = 'v5'")
    expect(sw).toContain('const SHELL_URL = BASE')
    expect(sw).toContain('missy-shell-${VERSION}')
    expect(sw).toContain('missy-runtime-${VERSION}')
  })

  it('pass-through is exactly the precache manifest under BASE plus the platform paths', () => {
    expect(sw).toContain('const PASS_EXACT = new Set([`${BASE}precache-manifest.json`])')
    expect(sw).toContain("const PASS_PREFIX = ['/mg', '/auth']")
    expect(sw).toContain('PASS_EXACT.has(url.pathname)')
    expect(sw).toContain('PASS_PREFIX.some((p) => url.pathname.startsWith(p))')
  })

  it('drops the retired per-app-backend and edge surfaces everywhere', () => {
    // dead routes stay dead in code AND comments — a reintroduction here
    // would silently re-root the worker's worldview
    expect(sw).not.toContain('/health')
    expect(sw).not.toContain("'/api'")
    expect(sw).not.toContain('/api/')
    expect(sw).not.toContain('cdn-cgi')
  })

  it('retires every Cloudflare Access artifact (recovery is the app layer now)', () => {
    // absent everywhere — code AND comments (the kid fragment catches a
    // half-edited leftover URL too)
    for (const absent of [
      'ACCESS_LOGIN',
      'ACCESS_LOGIN_URL',
      'loginRedirect',
      'isAuthRedirect',
      'isLoginPageOrRedirect',
      'ngjunsiang',
      '4d45bc06',
    ]) {
      expect(sw).not.toContain(absent)
    }
  })

  it('anchors the fallback shell and cacheFirst prefixes under BASE', () => {
    expect(sw).toContain('`${BASE}manifest.webmanifest`')
    for (const icon of ['icon-192.png', 'icon-512.png', 'maskable-192.png', 'maskable-512.png']) {
      expect(sw).toContain(`\`\${BASE}icons/${icon}\``)
    }
    expect(sw).toContain('`${BASE}assets/`')
    expect(sw).toContain('`${BASE}icons/`')
  })

  it('precacheShell fetches the build manifest (no-store) and settles per asset', () => {
    expect(sw).toContain('`${BASE}precache-manifest.json`')
    expect(sw).toContain('body.urls')
    expect(sw).toContain('Promise.allSettled')
    expect(sw).toContain("cache: 'no-store'")
  })

  it('races navigations against the cached shell (300ms) and a non-OK answer never wins', () => {
    expect(sw).toContain('const NAV_RACE_MS = 300')
    expect(sw).toContain('navigationRace')
    // navigationRace: a non-OK network answer loses the race to the cache
    expect(sw).toContain('if (!res.ok) return null')
    expect(sw).toContain("winner === 'timeout' || winner === null")
    // networkFirstNavigation: only a 200 wins; errors fall through to the shell
    expect(sw).toContain('if (fresh && fresh.ok)')
  })

  it('keeps the 503 text fallback when there is no cached shell and the network fails', () => {
    expect(sw).toContain('missy is offline and has no cached shell')
    expect(sw).toContain('status: 503')
  })

  it('funnels every cache write through the guarded GET-only choke point', () => {
    // exactly one real .put( call site — inside cachePut
    const putCallLines = codeLines(sw).filter((l) => /\b(?:cache|runtime)\w*\.put\(/.test(l))
    expect(putCallLines).toHaveLength(1)
    expect(putCallLines[0]).toContain('cache.put(request, res)')
    // the choke point gates on GET and the cache guard
    expect(sw).toContain("request.method !== 'GET' || !isCacheable(res)")
    expect(sw).toContain("res.ok && res.type === 'basic' && !res.redirected")
    // the fetch handler itself only ever handles GET/HEAD
    expect(sw).toContain("req.method !== 'GET' && req.method !== 'HEAD'")
  })

  it('manages only its own missy-* caches by explicit name (legacy v3 pair included)', () => {
    expect(sw).toContain(
      ".filter((k) => k.startsWith('missy-') && k !== SHELL_CACHE && k !== RUNTIME_CACHE)",
    )
    // the header documents that the legacy root-worker's v3 pair dies here
    expect(sw).toContain('missy-shell-v3')
    expect(sw).toContain('missy-runtime-v3')
    // every caches.match names its cache — no unscoped lookups on a
    // one-origin CacheStorage shared with sibling apps
    const matchLines = codeLines(sw).filter((l) => l.includes('caches.match('))
    expect(matchLines.length).toBeGreaterThan(0)
    for (const l of matchLines) expect(l).toContain('cacheName')
  })

  it('carries the build-stamp marker for the vite hash plugin', () => {
    expect(sw).toContain('// build:')
  })
})

describe('precacheShell() — the cache guard in action', () => {
  it('caches clean manifest assets and skips redirected / non-basic answers', async () => {
    const putMap = new Map<string, Response>()
    const listeners: Record<string, (ev: unknown) => void> = {}
    const fakeSelf = {
      location: { origin: 'https://missy.example' },
      addEventListener: (type: string, fn: (ev: unknown) => void) => {
        listeners[type] = fn
      },
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
    }
    const fakeCaches = {
      open: async () => ({
        put: async (k: string | Request, v: Response) => {
          // v4 precacheShell hands cachePut a Request — normalize for asserts
          putMap.set(typeof k === 'string' ? k : k.url, v)
        },
        add: () => {
          throw new Error('precacheShell must not use unguarded cache.add')
        },
      }),
    }
    const good = (url: string): Response => {
      const res = new Response('ok', { status: 200 })
      Object.defineProperty(res, 'type', { value: 'basic' })
      Object.defineProperty(res, 'url', { value: `https://missy.example${url}` })
      return res
    }
    const fakeFetch = async (input: string | Request) => {
      const url = typeof input === 'string' ? input : input.url
      if (url === `${APP_BASE}precache-manifest.json`) {
        return new Response(
          JSON.stringify({ urls: [`${APP_BASE}assets/app.js`, `${APP_BASE}assets/poisoned.js`] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url === `${APP_BASE}assets/poisoned.js`) {
        // a followed redirect (e.g. an HTML error/login page): ok but not clean
        const res = new Response('<html>not the asset</html>', { status: 200 })
        Object.defineProperty(res, 'redirected', { value: true })
        return res
      }
      return good(url)
    }

    // Node's Request rejects relative URLs (a worker resolves them against
    // its own script base) — a minimal stand-in keeps the sandbox faithful.
    class FakeRequest {
      url: string
      method = 'GET'
      constructor(url: string) {
        this.url = url
      }
    }

    const runner = new Function('self', 'caches', 'fetch', 'Response', 'URL', 'Request', sw)
    runner(fakeSelf, fakeCaches, fakeFetch, Response, URL, FakeRequest)

    let waitPromise: Promise<unknown> | undefined
    listeners.install({
      waitUntil: (p: Promise<unknown>) => {
        waitPromise = p
      },
    })
    await waitPromise

    expect(putMap.has(`${APP_BASE}assets/app.js`)).toBe(true)
    // Redirected / non-basic answers must NEVER enter SHELL_CACHE
    expect(putMap.has(`${APP_BASE}assets/poisoned.js`)).toBe(false)
  })
})

describe('precache manifest + build hash (vite plugins)', () => {
  it('the plugin module emits the manifest from the RESOLVED base and stamps sw.js', () => {
    expect(viteConfig).toContain("from './precache-plugin.js'")
    expect(viteConfig).toContain('missyPrecache()')
    expect(viteConfig).toContain('swBuildHashPlugin()')
    expect(precachePlugin).toContain('precache-manifest.json')
    expect(precachePlugin).toContain('configResolved(config)')
    expect(precachePlugin).toContain('resolvedBase = config.base')
    expect(precachePlugin).toContain('path.resolve(config.root, config.build.outDir)')
    expect(precachePlugin).toContain('manifestHash(manifest)')
  })

  it('a built dist/sw.js ends with a hash matching sha256(dist/precache-manifest.json)', () => {
    const dist = join(here, '..', 'dist')
    if (!existsSync(dist)) return // `npm test` without a prior build — run `npm run build -w @missy/web` first
    const manifest = readFileSync(join(dist, 'precache-manifest.json'))
    const builtSw = readFileSync(join(dist, 'sw.js'), 'utf8')
    const expected = `// build: ${createHash('sha256').update(manifest).digest('hex').slice(0, 12)}`
    expect(builtSw.trimEnd().endsWith(expected)).toBe(true)
  })

  it('the built manifest anchors every URL under APP_BASE', () => {
    const dist = join(here, '..', 'dist')
    if (!existsSync(dist)) return
    const manifest = JSON.parse(readFileSync(join(dist, 'precache-manifest.json'), 'utf8')) as { urls: string[] }
    expect(manifest.urls.length).toBeGreaterThan(0)
    expect(manifest.urls).toContain(APP_BASE) // the shell itself
    expect(manifest.urls).toContain(`${APP_BASE}manifest.webmanifest`)
    expect(manifest.urls.some((u) => u.startsWith(`${APP_BASE}assets/`) && u.endsWith('.js'))).toBe(true)
    expect(manifest.urls.some((u) => u.startsWith(`${APP_BASE}assets/`) && u.endsWith('.css'))).toBe(true)
    expect(manifest.urls).toContain(`${APP_BASE}icons/icon-192.png`)
    for (const u of manifest.urls) expect(u.startsWith(APP_BASE)).toBe(true)
  })
})
