/** Vite build plugins: emit `precache-manifest.json` (every static asset the
 *  service worker should precache, anchored under the app base) and stamp
 *  `sw.js` with a hash of that manifest. Any content change produces
 *  different hashed chunk names, a different manifest, and therefore a
 *  different sw.js — so the browser sees a "new" worker on EVERY deploy,
 *  reinstalls, and re-precaches the fresh chunks. Pure helpers are exported
 *  for tests. */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'

/** dist-relative file paths → precache URLs, anchored under `base` (the
 *  Vite-resolved app base, e.g. `/apps/missy/`). Deterministic and sorted so
 *  the manifest hash only moves when the bundle actually changes. Never
 *  lists the worker itself or the manifest (both must always come from the
 *  network). */
export function collectPrecacheUrls(files: string[], base = '/'): string[] {
  const urls = new Set<string>()
  for (const f of files) {
    const rel = f.split(path.sep).join('/')
    if (rel === 'index.html') {
      urls.add(base)
      continue
    }
    if (rel === 'sw.js' || rel === 'precache-manifest.json') continue
    if (rel.startsWith('assets/') && (rel.endsWith('.js') || rel.endsWith('.css'))) {
      urls.add(`${base}${rel}`)
      continue
    }
    if (rel === 'manifest.webmanifest' || rel.startsWith('icons/')) urls.add(`${base}${rel}`)
  }
  return [...urls].sort()
}

/** SHA-256 of the manifest bytes, truncated to 12 hex chars. */
export function manifestHash(manifestJson: string): string {
  return createHash('sha256').update(manifestJson, 'utf8').digest('hex').slice(0, 12)
}

// Resolved from the actual Vite config — never a CWD-relative guess.
let resolvedBase = '/'

/** public/ + shell files, dist-relative. Vite copies the public dir AFTER
 *  rollup generates the bundle, and index.html is not guaranteed to be in
 *  the bundle keys when this hook runs — both are listed here instead
 *  (collectPrecacheUrls re-anchors them under `base`; index.html maps to the
 *  shell URL itself, and the Set dedupes). */
const PUBLIC_SHELL_FILES = [
  'index.html',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-192.png',
  'icons/maskable-512.png',
  'icons/apple-touch-icon.png',
]

/** Emit `dist/precache-manifest.json` listing the app base + every built
 *  chunk/asset so the service worker precaches the entire app shell on
 *  install (offline-first Layer 1). URLs are re-anchored from the RESOLVED
 *  base — never a guessed constant. */
export function missyPrecache(): Plugin {
  return {
    name: 'missy-precache-manifest',
    apply: 'build',
    configResolved(config) {
      resolvedBase = config.base
    },
    generateBundle(_options, bundle) {
      // bundle keys are dist-relative but rollup leads them with '/'; the
      // collector expects bare dist-relative paths. index.html stays in the
      // list — collectPrecacheUrls maps it to the shell URL.
      const built = Object.keys(bundle)
        .filter((fileName) => !fileName.endsWith('.map'))
        .map((fileName) => (fileName.startsWith('/') ? fileName.slice(1) : fileName))
      const urls = collectPrecacheUrls([...PUBLIC_SHELL_FILES, ...built], resolvedBase)
      this.emitFile({
        type: 'asset',
        fileName: 'precache-manifest.json',
        source: `${JSON.stringify({ urls }, null, 2)}\n`,
      })
    },
  }
}

/** Stamp every build into `dist/sw.js`. The SW re-installs (and re-precaches
 *  all new hashed /assets/* chunks) only when its BYTE content changes — but
 *  a content-hash-of-sw-only build can produce identical bytes even when the
 *  hashed chunks below it all changed. So each build appends
 *  `\n// build: <hash12>` where hash12 is a short SHA-256 over the emitted
 *  precache-manifest.json (which lists every hashed asset): ANY deploy that
 *  changes the bundle produces a byte-different sw.js, guaranteeing the
 *  install → re-precache cycle runs on clients. Uses the RESOLVED outDir (not
 *  a CWD-relative 'dist'), and runs in `writeBundle` — Vite copies the public
 *  dir (where sw.js lives) BEFORE rollup writes the bundle, and the manifest
 *  above is emitted into the same bundle, so both are on disk by then. */
export function swBuildHashPlugin(): Plugin {
  let outDirPath = 'dist'
  return {
    name: 'missy-sw-build-hash',
    apply: 'build',
    configResolved(config) {
      outDirPath = path.resolve(config.root, config.build.outDir)
    },
    writeBundle() {
      try {
        const swPath = path.join(outDirPath, 'sw.js')
        const manifest = readFileSync(path.join(outDirPath, 'precache-manifest.json'), 'utf8')
        // Replace any existing trailing `// build:` stamp idempotently rather than blindly appending.
        const existing = readFileSync(swPath, 'utf8').replace(/(?:\r?\n\/\/ build: [0-9a-f]+)*\r?\n?$/, '')
        writeFileSync(swPath, `${existing}\n// build: ${manifestHash(manifest)}\n`)
      } catch (err) {
        this.warn(`sw build-hash stamp failed: ${err instanceof Error ? err.message : String(err)}`)
      }
    },
  }
}
