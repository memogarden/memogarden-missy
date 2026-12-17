#!/usr/bin/env node
/** Assemble an installable MemoGarden app package for missy (client-platform
 *  spec §4.1): one directory per app under the platform's apps root —
 *
 *      <out>/missy/memogarden.app.yaml   the repo-root manifest, verbatim
 *      <out>/missy/dist/                 the built web bundle (packages/web/dist)
 *
 *  Install = point MEMOGARDEN_APPS_DIR (or TOML `[platform] apps_dir`) at
 *  `<out>`, or copy `<out>/missy` into an existing apps root. The platform
 *  then serves entry.webapp at /apps/missy/ (spec §11.2). The slug must equal
 *  the directory name; the platform validates the rest when it loads the app.
 *
 *  Usage:
 *    npm run package:app                        # build + package → build/apps
 *    node scripts/package-app.mjs --out <dir>   # package an existing build
 *
 *  Only touches `<out>/missy`. Run it from the missy repo whose web build is
 *  the platform build — a different repo, a missing/stale build, a
 *  root-anchored (pre-webapp-mode) dist, or a slug-mismatched manifest is
 *  refused below. BUILD IN A WORKTREE: the primary checkout's gitignored
 *  dist/ is what the live missy.service serves — never build over it
 *  (readly incident gotcha 1).
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SLUG = 'missy'
const APP_BASE = '/apps/missy/'
const DIST = path.join(ROOT, 'packages', 'web', 'dist')
const MANIFEST = path.join(ROOT, 'memogarden.app.yaml')

function fail(message) {
  console.error(`package-app: ${message}`)
  process.exit(1)
}

function arg(name, fallback) {
  const i = process.argv.indexOf(name)
  return i === -1 ? fallback : process.argv[i + 1]
}

const out = path.resolve(arg('--out', path.join(ROOT, 'build', 'apps')))
const target = path.join(out, SLUG)

// --- preconditions ----------------------------------------------------------

// Wrong-repo refusal: this script packages the missy repo only — running a
// copied script from inside a sibling checkout must not assemble missy from
// foreign sources even if a manifest there happens to claim the slug.
const repoName = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).name
if (repoName !== 'memogarden-missy') fail(`wrong repo dir: ${ROOT} is "${repoName ?? 'nameless'}", expected memogarden-missy`)

const indexPath = path.join(DIST, 'index.html')
if (!existsSync(indexPath)) fail(`no web build at ${DIST} — run: npm run build -w @missy/web`)
for (const required of ['sw.js', 'manifest.webmanifest', 'precache-manifest.json']) {
  if (!existsSync(path.join(DIST, required))) fail(`web build is missing ${required}`)
}
if (!existsSync(MANIFEST)) fail(`missing ${MANIFEST}`)

// A platform build anchors every asset under the app prefix. A root-anchored
// dist is the legacy origin-root build (still what missy.service serves from
// the primary checkout) — installing that would 404 on every asset.
const html = readFileSync(indexPath, 'utf8')
if (html.includes('src="/assets/') || html.includes('href="/manifest.webmanifest')) {
  fail(`dist/index.html is root-anchored (pre-webapp-mode build) — rebuild with base ${APP_BASE}`)
}
if (!html.includes(APP_BASE)) fail(`dist/index.html does not reference ${APP_BASE}`)

// Same anchor contract for the SW precache list: every URL must sit under the
// app prefix (a stray root-absolute URL would bypass the path-scoped worker).
let precache
try {
  precache = JSON.parse(readFileSync(path.join(DIST, 'precache-manifest.json'), 'utf8'))
} catch {
  fail(`dist/precache-manifest.json is not valid JSON — rebuild with base ${APP_BASE}`)
}
const precacheUrls = Array.isArray(precache.urls) ? precache.urls.map(String) : []
if (precacheUrls.length === 0) fail(`dist/precache-manifest.json lists no URLs — rebuild with base ${APP_BASE}`)
const offBase = precacheUrls.filter((u) => !u.startsWith(APP_BASE))
if (offBase.length > 0) {
  fail(`dist is not ${APP_BASE}-anchored — precache-manifest.json URLs off-base: ${offBase.join(', ')}`)
}

const slug = /^slug:\s*(\S+)\s*$/m.exec(readFileSync(MANIFEST, 'utf8'))?.[1]
if (slug !== SLUG) fail(`manifest slug is ${slug ?? 'missing'}, expected ${SLUG}`)

// --- assemble ---------------------------------------------------------------

// Only ever replace a directory that is already a missy package — never an
// unrelated folder that merely shares the name.
if (existsSync(target)) {
  if (!existsSync(path.join(target, 'memogarden.app.yaml'))) {
    fail(`refusing to replace ${target} — not a missy app package (no memogarden.app.yaml)`)
  }
  rmSync(target, { recursive: true, force: true })
}
mkdirSync(target, { recursive: true })
cpSync(MANIFEST, path.join(target, 'memogarden.app.yaml'))
cpSync(DIST, path.join(target, 'dist'), { recursive: true })

const files = readdirSync(path.join(target, 'dist'), { recursive: true }).filter((f) => statSync(path.join(target, 'dist', f)).isFile())
console.log(`package-app: wrote ${target}`)
console.log(`package-app:   memogarden.app.yaml (slug ${slug}, entry.webapp dist/)`)
console.log(`package-app:   dist/ — ${files.length} files, ${(files.map((f) => statSync(path.join(target, 'dist', f)).size).reduce((a, b) => a + b, 0) / 1024).toFixed(0)} KiB`)
