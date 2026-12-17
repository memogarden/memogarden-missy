/** Playwright E2E for missy in webapp mode (real Chrome, scratch stack).
 *
 * Boots a SCRATCH fake platform on an unused port (default 17431): a fake
 * MemoGarden platform origin that serves the built bundle at /apps/missy/
 * (static files + Service-Worker-Allowed, no SPA fallback — the platform's
 * exact shape) and answers /auth/session (BFF cookie session + CSRF
 * double-submit), POST /mg, and GET /api/v1/items like the real platform.
 * Nothing here touches production state or services, and nothing runs
 * `missy serve` — the standalone server keeps its own unit tests (it is the
 * break-glass mode, retired as a deployment only).
 *
 * Flow: build stamp + precache manifest + SW scope → session-dead banner
 * hosts the login panel → BFF sign-in → log list renders → thread renders
 * (day separators, tombstone, quote, chips) → sidebar two-pane: the list
 * stays beside the thread, the ☰ toggle collapses/expands it → mobile
 * viewport: sidebar collapsed by default, drawer overlays without reflow,
 * selecting a conversation closes it → Details hideaway via the
 * served /api/v1/items lane → search → hit deep-links to
 * /apps/missy/message/<uuid> → cold deep link resolves through the SW
 * fallback (the platform 404s extension-less paths) → cold offline reload
 * paints the cached shell with truthful states, no crashes.
 *
 * Run from the repo root:  node scripts/e2e-offline.mjs
 *
 * `--serve-only` skips the browser flow: it boots the SAME scratch platform
 * (same code path and shape as the E2E boot) and serves until SIGINT/SIGTERM,
 * so the app can be driven from an external browser (e.g. terrarium) for a
 * visual repro. It also extends the seed universe with a long-title
 * conversation (the sidebar width-bug repro subject) and rows covering every
 * message-structure treatment (system line, unknown sender, same-sender
 * pair, kind tags — SERVE_ONLY_MESSAGES only); the recorded E2E
 * scenario keeps its original two-conversation universe.
 *
 *   node scripts/e2e-offline.mjs --serve-only   (E2E_PORT overrides the port)
 */
import { createServer } from 'node:http'
import { readFileSync, existsSync, statSync } from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const serveOnly = process.argv.includes('--serve-only')
let chromium = null
if (!serveOnly) {
  ;({ chromium } = await import(
    'file:///home/kureshii/memogarden/mg-project-studio/node_modules/playwright/index.mjs'
  ))
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const WEB_DIST = path.join(ROOT, 'packages', 'web', 'dist')
const APP_BASE = '/apps/missy/'
const PORT = Number(process.env.E2E_PORT) || 17431
const BASE = `http://127.0.0.1:${PORT}`

// --- fake MemoGarden platform ------------------------------------------------

const log1 = {
  uuid: 'core_c1',
  type: 'ConversationLog',
  data: { source: 'whatsapp', chat: 'Garden Chat', title: 'Garden Chat', chat_type: 'direct', scopes: [], items: [] },
}
const log2 = {
  uuid: 'core_c2',
  type: 'ConversationLog',
  data: { source: 'whatsapp', chat: 'NYJC Choir', title: 'NYJC Choir', chat_type: 'group', scopes: [], items: [] },
}
// serve-only only: a ≥35-char title so sidebar width bugs reproduce in the
// list column. Kept out of the recorded E2E scenario's universe (its step 4
// pins the list at '2 records') — existing steps stay green untouched.
const LUCA_CHAT = 'Luca - Gentleness 2027 family group chat'
const log3 = {
  uuid: 'core_c3',
  type: 'ConversationLog',
  data: { source: 'whatsapp', chat: LUCA_CHAT, title: LUCA_CHAT, chat_type: 'group', scopes: [], items: [] },
}
const msg = (uuid, overrides = {}) => ({
  uuid,
  type: 'Message',
  data: { sender: 'Kai', channel: 'Garden Chat', body: `body of ${uuid}`, message_type: 'text', ...overrides.data },
  metadata: { source: 'whatsapp', wa_chat_jid: 'Garden Chat', kind: 'message', ...overrides.metadata },
  realized_at: overrides.realized_at,
})
const E2E_MESSAGES = [
  msg('soil_m1', { realized_at: '2026-12-08T10:30:00Z', data: { sender: 'Kai', body: 'morning walk today?' } }),
  msg('soil_m2', {
    realized_at: '2026-12-08T10:31:00Z',
    data: { sender: 'Noor', body: 'yes — 7am at the gate', quote_preview: 'morning walk today?' },
  }),
  msg('soil_m3', {
    realized_at: '2026-12-08T11:00:00Z',
    metadata: { kind: 'tombstone' },
    data: { sender: 'Kai', body: 'This message was deleted' },
  }),
  msg('soil_m4', {
    realized_at: '2026-12-09T09:00:00Z',
    data: { sender: 'Kai', body: 'brought the field notebook', edited: true, attachments: [{ filename: 'notebook.jpg' }] },
    metadata: { reactions: [{ emoji: '👍', count: 2 }] },
  }),
]
const SERVE_ONLY_MESSAGES = [
  msg('soil_m5', {
    realized_at: '2027-01-03T18:12:00Z',
    data: { sender: 'Luca', channel: LUCA_CHAT, body: 'dinner at the grandparents’ on saturday?' },
    metadata: { wa_chat_jid: LUCA_CHAT },
  }),
  msg('soil_m6', {
    realized_at: '2027-01-03T18:20:00Z',
    data: { sender: 'Mei', channel: LUCA_CHAT, body: 'yes — 6pm, bring the board games' },
    metadata: { wa_chat_jid: LUCA_CHAT },
  }),
  // message-structure seeds (brief R7): every new treatment, in this
  // serve-only chat only — the recorded E2E universe stays untouched.
  msg('soil_m7', {
    realized_at: '2027-01-03T18:25:00Z',
    // system event line (R2): centered, no bubble, no sender label; resets
    // the sender anchor for the rows after it (R6)
    data: { sender: '', channel: LUCA_CHAT, body: '+65 9123 4567 joined from the community', message_type: 'system' },
    metadata: { wa_chat_jid: LUCA_CHAT, kind: 'system' },
  }),
  msg('soil_m8', {
    realized_at: '2027-01-03T18:26:00Z',
    // identity not captured (R4): no data.sender and no wa_sender_jid →
    // the 'unknown' fallback label
    data: { sender: '', channel: LUCA_CHAT, body: 'hello — is this the carpool group?' },
    metadata: { wa_chat_jid: LUCA_CHAT, kind: 'text' },
  }),
  msg('soil_m9', {
    realized_at: '2027-01-03T18:27:00Z',
    // consecutive same-sender pair, part 1 (R3): re-anchored after the
    // system line above, so this row carries the sender label again
    data: { sender: 'Mei', channel: LUCA_CHAT, body: 'the lake photos are in the shared drive' },
    metadata: { wa_chat_jid: LUCA_CHAT, kind: 'text' },
  }),
  msg('soil_m10', {
    realized_at: '2027-01-03T18:28:00Z',
    // part 2: same sender → label omitted, the bubble shows the extent (R3)
    data: { sender: 'Mei', channel: LUCA_CHAT, body: 'password is the usual one' },
    metadata: { wa_chat_jid: LUCA_CHAT, kind: 'text' },
  }),
  msg('soil_m11', {
    realized_at: '2027-01-03T18:30:00Z',
    // kind tag (R5): audio → lowercase 'audio' chip (message_type per the
    // importer KIND_MAP: audio collapses to 'file')
    data: { sender: 'Luca', channel: LUCA_CHAT, body: '', message_type: 'file' },
    metadata: { wa_chat_jid: LUCA_CHAT, kind: 'audio' },
  }),
  msg('soil_m12', {
    realized_at: '2027-01-03T18:31:00Z',
    // kind tag (R5): sticker chip (collapses to message_type 'image')
    data: { sender: 'Mei', channel: LUCA_CHAT, body: '', message_type: 'image' },
    metadata: { wa_chat_jid: LUCA_CHAT, kind: 'sticker' },
  }),
]
const LOGS = serveOnly ? [log1, log2, log3] : [log1, log2]
const MESSAGES = serveOnly ? [...E2E_MESSAGES, ...SERVE_ONLY_MESSAGES] : E2E_MESSAGES

const CREDENTIALS = { username: 'operator', password: 'secret' }
const CSRF_TOKEN = 'scratch-csrf-token'
/** cookie name → value for the single scratch browser session. */
const sessionCookies = new Map()

function parseCookies(req) {
  const header = req.headers.cookie ?? ''
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    sessionCookies.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim())
  }
}

function cookieHeader(req, updates = {}) {
  const all = new Map(sessionCookies)
  for (const [k, v] of Object.entries(updates)) {
    if (v === null) all.delete(k)
    else all.set(k, v)
  }
  return [...all].map(([k, v]) => `${k}=${v}`).join('; ')
}

function fakePlatform() {
  const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.webmanifest': 'application/manifest+json',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
  }
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const json = (status, payload, extraHeaders = {}) => {
        res.writeHead(status, { 'content-type': 'application/json', ...extraHeaders })
        res.end(JSON.stringify(payload))
      }
      parseCookies(req)
      const hasSession = sessionCookies.has('mg_app_session')

      // --- BFF session lane (platform shape: web_session.py) ---------------
      if (url.pathname === '/auth/session') {
        if (req.method === 'POST') {
          const creds = JSON.parse(body)
          if (creds.username !== CREDENTIALS.username || creds.password !== CREDENTIALS.password) {
            return json(401, { error: { type: 'AuthenticationError', message: 'Invalid username or password', details: { code: 'invalid_credentials' } } })
          }
          const set = {
            'set-cookie': [
              `mg_app_session=scratch-session; Path=/; HttpOnly; SameSite=Lax`,
              `mg_app_csrf=${CSRF_TOKEN}; Path=/; SameSite=Lax`,
            ],
          }
          return json(200, { message: 'Logged in', user: { id: 'u1', username: 'operator', is_admin: true }, csrf_token: CSRF_TOKEN }, set)
        }
        if (req.method === 'GET') {
          if (!hasSession) {
            return json(401, { error: { type: 'AuthenticationError', message: 'Invalid session', details: { code: 'invalid_session' } } })
          }
          return json(200, { user: { id: 'u1', username: 'operator', is_admin: true }, csrf_token: CSRF_TOKEN })
        }
        if (req.method === 'DELETE') {
          if (!hasSession) {
            return json(401, { error: { type: 'AuthenticationError', message: 'Invalid session', details: { code: 'invalid_session' } } })
          }
          if (req.headers['x-mg-csrf'] !== sessionCookies.get('mg_app_csrf')) {
            return json(403, { error: { type: 'PermissionDenied', message: 'csrf', details: { code: 'csrf_failed' } } })
          }
          const set = {
            'set-cookie': [
              `mg_app_session=; Path=/; Max-Age=0`,
              `mg_app_csrf=; Path=/; Max-Age=0`,
            ],
          }
          sessionCookies.clear()
          return json(200, { message: 'Logged out' }, set)
        }
        return json(405, { error: `no route ${req.method} /auth/session` })
      }

      // --- data lanes: /mg verbs + the served /api/v1/items inspector -----
      if (req.method === 'POST' && url.pathname === '/mg') {
        // platform CSRF posture: unsafe methods double-submit the pair
        if (!hasSession) {
          return json(401, { error: { type: 'AuthenticationError', message: 'sign in required', details: { code: 'missing_auth' } } })
        }
        if (req.headers['x-mg-csrf'] !== sessionCookies.get('mg_app_csrf')) {
          return json(403, { error: { type: 'PermissionDenied', message: 'csrf', details: { code: 'csrf_failed' } } })
        }
        const op = JSON.parse(body)
        if (op.op === 'query' && op.target_type === 'fact' && op.type === 'Message') {
          // platform shape: the wa_chat_jid join filter is honored server-side
          const jid = op.filters?.['metadata.wa_chat_jid']
          const hits = jid ? MESSAGES.filter((x) => x.metadata.wa_chat_jid === jid) : MESSAGES
          return json(200, { ok: true, actor: 'u', timestamp: 't', result: { results: hits, total: hits.length } })
        }
        if (op.op === 'query' && op.target_type === 'entity' && op.type === 'ConversationLog') {
          if (op.filters?.chat) {
            const found = LOGS.find((l) => l.data.chat === op.filters.chat)
            return json(200, { ok: true, actor: 'u', timestamp: 't', result: { results: found ? [found] : [] } })
          }
          const start = op.start_index ?? 0
          const page = LOGS.slice(start, start + (op.count ?? 100))
          return json(200, { ok: true, actor: 'u', timestamp: 't', result: { results: page, total: LOGS.length } })
        }
        if (op.op === 'get') {
          const target = String(op.target ?? '')
          const m = MESSAGES.find((x) => x.uuid === target || `soil_${x.uuid}` === target)
          if (m) return json(200, { ok: true, actor: 'u', timestamp: 't', result: m })
          const log = LOGS.find((l) => l.uuid === target || l.uuid.slice('core_'.length) === target)
          if (log) return json(200, { ok: true, actor: 'u', timestamp: 't', result: log })
          return json(200, { ok: false, error: { type: 'not_found', message: `no such record ${target}` } })
        }
        if (op.op === 'search') {
          const q = String(op.query ?? '').toLowerCase()
          const hits = MESSAGES.filter((m) => (m.data.body ?? '').toLowerCase().includes(q)).map((m) => ({
            kind: 'fact',
            uuid: m.uuid,
            type: 'Message',
            data: m.data,
          }))
          return json(200, { ok: true, actor: 'u', timestamp: 't', result: { results: hits, count: hits.length } })
        }
        return json(200, { ok: false, error: { type: 'unknown_op', message: `unknown op ${op.op}` } })
      }
      const itemMatch = /^\/api\/v1\/items\/(.+)$/.exec(url.pathname)
      if (req.method === 'GET' && itemMatch) {
        if (!hasSession) {
          return json(401, { error: { type: 'AuthenticationError', message: 'sign in required', details: { code: 'missing_auth' } } })
        }
        const m = MESSAGES.find((x) => x.uuid === decodeURIComponent(itemMatch[1]))
        if (!m) return json(404, { error: { type: 'NotFound', message: 'item not found' } })
        return json(200, {
          item: { uuid: m.uuid, type: 'Message', realized_at: m.realized_at, data: m.data, metadata: m.metadata },
          files: m.data.attachments?.length
            ? [{ uuid: 'soil_f1', type: 'File', data: { filename: m.data.attachments[0].filename }, metadata: {} }]
            : [],
          parents: [],
        })
      }

      // --- the app surface: /apps/missy/ static, NO SPA fallback ----------
      // Exactly the platform's shape (apps.py): send_from_directory semantics
      // — real files only, JSON 404 for everything else (extension-less
      // deep links included; the installed SW's navigation fallback is what
      // makes them work, mirroring production).
      if (url.pathname === APP_BASE) {
        return serveFile('index.html')
      }
      if (url.pathname === `${APP_BASE}sw.js`) {
        return serveFile('sw.js', { 'service-worker-allowed': APP_BASE, 'cache-control': 'no-cache' })
      }
      if (url.pathname.startsWith(APP_BASE)) {
        return serveFile(url.pathname.slice(APP_BASE.length))
      }
      return json(404, { error: { type: 'NotFound', message: `no route ${req.method} ${url.pathname}` } })

      function serveFile(rel, extraHeaders = {}) {
        const resolved = path.normalize(path.join(WEB_DIST, rel))
        if (!resolved.startsWith(WEB_DIST) || !existsSync(resolved) || !statSync(resolved).isFile()) {
          return json(404, { error: { type: 'NotFound', message: `no such file '${rel}' in app 'missy'` } })
        }
        const type = MIME[path.extname(resolved)] ?? 'application/octet-stream'
        res.writeHead(200, { 'content-type': type, ...extraHeaders })
        res.end(readFileSync(resolved))
      }
    })
  })
  return new Promise((resolve) => server.listen(PORT, '127.0.0.1', () => resolve(server)))
}

// --- harness ----------------------------------------------------------------

function fail(label, err) {
  console.error(`E2E FAIL — ${label}:`, err?.message ?? err)
  process.exitCode = 1
}

async function expect(label, fn) {
  try {
    await fn()
    console.log(`  ok: ${label}`)
  } catch (e) {
    fail(label, e)
    throw e
  }
}

const settle = (ms = 250) => new Promise((r) => setTimeout(r, ms))

// --- the scenario ------------------------------------------------------------

const platform = await fakePlatform()
const platformPort = platform.address()?.port ?? 0

if (serveOnly) {
  console.log('serve-only: fake platform up, no browser — drive the app from an external client')
  console.log(`  base URL:   ${BASE}`)
  console.log(`  app URL:    ${BASE}${APP_BASE}`)
  console.log(`  login:      ${CREDENTIALS.username} / ${CREDENTIALS.password}`)
  console.log('  seeded conversations:')
  for (const log of LOGS) console.log(`    ${log.uuid}  ${log.data.title || log.data.chat}`)
  let closing = false
  const shutdown = (sig) => {
    if (closing) return
    closing = true
    console.log(`\n${sig} — closing scratch platform`)
    platform.closeAllConnections?.()
    platform.close(() => process.exit(0))
  }
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  await new Promise(() => {}) // serve until a signal shuts us down
}

let browser
try {
  console.log(`scratch platform origin on ${BASE} (fake /auth/session + /mg + served items lane, app at ${APP_BASE})`)

  browser = await chromium.launch({
    executablePath: '/usr/sbin/google-chrome-stable',
    headless: true,
  })
  const context = await browser.newContext()
  const page = await context.newPage()

  const badResponses = []
  page.on('response', (res) => {
    // the SW-fallback deep link and offline reloads legitimately see 4xx/5xx
    // from the network side — only flag real in-app failures via pageerror
    if (res.status() >= 400 && !res.url().includes(`${APP_BASE}message/`)) badResponses.push(`${res.status()} ${res.url()}`)
  })
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e)))

  // 1 — build artifacts served with the platform's SW headers
  await expect('worker served under the app prefix with Service-Worker-Allowed + build stamp', async () => {
    const res = await fetch(`${BASE}${APP_BASE}sw.js`)
    if (res.headers.get('service-worker-allowed') !== APP_BASE) throw new Error('Service-Worker-Allowed missing')
    const text = await res.text()
    if (!/\/\/ build: [0-9a-f]{12}\n$/.test(text)) throw new Error('sw.js missing build stamp')
    const manifest = await (await fetch(`${BASE}${APP_BASE}precache-manifest.json`)).json()
    if (!Array.isArray(manifest.urls) || manifest.urls.length < 5) throw new Error('precache manifest too small')
    if (manifest.urls.some((u) => !u.startsWith(APP_BASE))) throw new Error('precache manifest off-base')
  })

  // 2 — dead session: the shell paints with the banner (no login gate)
  await page.goto(`${BASE}${APP_BASE}`, { waitUntil: 'load' })
  await expect('service worker activates with the path-scoped scope', async () => {
    await page.evaluate(() => navigator.serviceWorker.ready)
    const scope = await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r?.scope))
    if (scope !== `${BASE}${APP_BASE}`) throw new Error(`scope: ${scope}`)
  })
  await expect('session-dead banner hosts the login panel (no full-screen login gate)', async () => {
    await page.waitForSelector('[data-testid="login-panel"]', { timeout: 15_000 })
    if (await page.$('.login-wrap')) throw new Error('legacy full-screen login gate is back')
  })

  // 3 — BFF sign-in through the panel
  await expect('banner panel signs in to POST /auth/session', async () => {
    await page.fill('#login-username', CREDENTIALS.username)
    await page.fill('#login-password', CREDENTIALS.password)
    await page.click('[data-testid="login-panel"] button:has-text("Sign in")')
    await page.waitForSelector('.topbar', { timeout: 15_000 })
    await page.waitForSelector('[data-testid="login-panel"]', { state: 'detached', timeout: 15_000 })
  })

  // 4 — the list
  await expect('conversation list renders from the /mg entity universe', async () => {
    await page.waitForSelector('.log-row:has-text("Garden Chat")', { timeout: 15_000 })
    await page.waitForSelector('.log-row:has-text("NYJC Choir")', { timeout: 15_000 })
    const count = await page.textContent('.list-header .count')
    if (!count.includes('2 records')) throw new Error(`count line: ${count}`)
  })

  // 5 — the thread
  await expect('thread renders with separators, tombstone, quote, chips', async () => {
    await page.click('.log-row:has-text("Garden Chat")')
    await page.waitForSelector('.thread-title:has-text("Garden Chat")', { timeout: 15_000 })
    const msgs = await page.$$('.msg')
    if (msgs.length !== 4) throw new Error(`expected 4 message rows, got ${msgs.length}`)
    if ((await page.$$('.day-sep')).length !== 2) throw new Error('expected 2 day separators')
    if ((await page.$$('.msg.tombstone')).length !== 1) throw new Error('expected 1 tombstone row')
    if ((await page.$$('.quote')).length !== 1) throw new Error('expected 1 quote preview')
    const body = await page.textContent('.thread-body')
    if (!body.includes('edited')) throw new Error('edited tag missing')
    if (!body.includes('👍 ×2')) throw new Error('reaction chip missing')
    if (!body.includes('notebook.jpg')) throw new Error('attachment chip missing')
    const header = await page.textContent('.thread-header')
    if (!header.includes('4 messages recorded')) throw new Error(`recorded count missing: ${header}`)
    if (!(await page.url().includes('/apps/missy/log/core_c1'))) throw new Error(`url not anchored: ${page.url()}`)
  })

  // 5b — desktop: the conversation list stays beside the transcript (the
  // sidebar directive) and the shell toggle collapses / re-expands it
  await expect('sidebar stays beside the thread; the ☰ toggle collapses and re-expands it', async () => {
    await page.waitForSelector('.pane-list .log-row:has-text("NYJC Choir")', { timeout: 15_000 })
    const listLeft = await page.$eval('.pane-list', (el) => el.getBoundingClientRect().left)
    const threadLeft = await page.$eval('.thread-pane', (el) => el.getBoundingClientRect().left)
    if (threadLeft <= listLeft) throw new Error(`thread not beside the list: list=${listLeft} thread=${threadLeft}`)
    // column geometry: a row must span the list column — the squeezed-strip
    // failure mode (the pane flexing as a row) renders ~25px-wide rows
    const rowWidth = await page.$eval('.pane-list .log-row', (el) => el.getBoundingClientRect().width)
    if (rowWidth < 250) throw new Error(`two-pane list row squeezed to ${Math.round(rowWidth)}px`)
    await page.click('.sidebar-toggle')
    await page.waitForSelector('.app[data-sidebar="closed"]', { timeout: 10_000 })
    const hidden = await page.$eval('.pane-list', (el) => getComputedStyle(el).display)
    if (hidden !== 'none') throw new Error(`collapsed list still displayed: ${hidden}`)
    const col = await page.$eval('.thread-pane', (el) => `${getComputedStyle(el).gridColumnStart}/${getComputedStyle(el).gridColumnEnd}`)
    if (!col.startsWith('1/')) throw new Error(`collapsed thread column: ${col}`)
    await page.click('.sidebar-toggle')
    await page.waitForSelector('.app[data-sidebar="open"]', { timeout: 10_000 })
  })

  // 5c — mobile: the sidebar is collapsed by default; the toggle opens it as
  // a fixed drawer overlaying the thread (never reflowing it), and selecting
  // a conversation navigates AND closes the drawer
  await expect('mobile drawer: collapsed default, overlay open, select closes it', async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`${BASE}${APP_BASE}log/core_c1`, { waitUntil: 'load' })
    await page.waitForSelector('.thread-title:has-text("Garden Chat")', { timeout: 15_000 })
    if ((await page.$('.app[data-sidebar]')) !== null) throw new Error('mobile boot carries an explicit sidebar preference')
    const listDisplay = await page.$eval('.pane-list', (el) => getComputedStyle(el).display)
    if (listDisplay !== 'none') throw new Error(`mobile default list display: ${listDisplay}`)
    await page.click('.sidebar-toggle')
    await page.waitForSelector('.app[data-sidebar="open"]', { timeout: 10_000 })
    const drawerPos = await page.$eval('.pane-list', (el) => getComputedStyle(el).position)
    if (drawerPos !== 'fixed') throw new Error(`drawer position: ${drawerPos}`)
    const threadLeft = await page.$eval('.thread-pane', (el) => el.getBoundingClientRect().left)
    if (threadLeft !== 0) throw new Error(`drawer reflowed the thread: left=${threadLeft}`)
    await page.click('.pane-list .log-row:has-text("NYJC Choir")')
    await page.waitForSelector('.thread-title:has-text("NYJC Choir")', { timeout: 15_000 })
    if (!(await page.url().includes('/apps/missy/log/core_c2'))) throw new Error(`url: ${page.url()}`)
    if ((await page.$('.app[data-sidebar]')) !== null) throw new Error('drawer did not close on selection')
  })

  // 5d — back on the desktop viewport, pick the other conversation straight
  // from the list column (two-pane navigation)
  await expect('desktop two-pane navigation via the sidebar column', async () => {
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.waitForSelector('.pane-list .log-row:has-text("Garden Chat")', { timeout: 15_000 })
    await page.click('.pane-list .log-row:has-text("Garden Chat")')
    await page.waitForSelector('.thread-title:has-text("Garden Chat")', { timeout: 15_000 })
    const msgs = await page.$$('.msg')
    if (msgs.length !== 4) throw new Error(`expected 4 message rows, got ${msgs.length}`)
  })

  // 6 — the Details hideaway (on the record that carries a File). Details is
  // hover-revealed on fine pointers (handbook §1.2), so hover first — the
  // same path a real user takes.
  await expect('message Details dialog shows inspector data from the served items lane', async () => {
    await page.hover('.msg[data-uuid="soil_m4"]')
    await page.click('.msg[data-uuid="soil_m4"] >> text=Details')
    await page.waitForSelector('.meta-dialog', { timeout: 10_000 })
    await page.waitForFunction(
      () => document.querySelector('.meta-dialog')?.textContent.includes('notebook.jpg'),
      { timeout: 10_000 },
    )
    const text = await page.textContent('.meta-dialog')
    if (!text.includes('soil_m4')) throw new Error('uuid row missing')
    await page.click('.meta-dialog-head button:has-text("Close")')
    await page.waitForSelector('.meta-dialog', { state: 'detached', timeout: 10_000 })
  })

  // 7 — search → hit → message permalink (anchored)
  await expect('search finds the message and deep-links to its thread', async () => {
    await page.click('.thread-header .back')
    await page.waitForSelector('.search-form', { timeout: 10_000 })
    await page.fill('#log-search', 'walk')
    await page.click('.search-row button')
    await page.waitForSelector('.result-row', { timeout: 15_000 })
    const excerpt = await page.textContent('.result-excerpt')
    if (!excerpt.includes('morning walk')) throw new Error(`excerpt: ${excerpt}`)
    await page.click('.result-row')
    await page.waitForSelector('.thread-title:has-text("Garden Chat")', { timeout: 15_000 })
    if (!(await page.$('.msg.anchored'))) throw new Error('anchored message missing')
    if (!(await page.url().includes('/apps/missy/message/soil_m1'))) throw new Error(`url: ${page.url()}`)
  })

  // 8 — cold deep link: the platform 404s the extension-less path; the
  // installed worker's navigation fallback serves the cached shell and the
  // route resolves + anchors (artilab shape)
  await expect('cold /apps/missy/message/<uuid> deep link resolves and anchors', async () => {
    await page.goto(`${BASE}/apps/missy/message/soil_m4`, { waitUntil: 'load' })
    await page.waitForSelector('.thread-title:has-text("Garden Chat")', { timeout: 15_000 })
    await page.waitForSelector('.msg.anchored[data-uuid="soil_m4"]', { timeout: 15_000 })
  })

  // 9 — cold offline reload: the cached shell paints (SW race), failures are
  // truthful error states, never a crash or a browser error page
  await context.setOffline(true)
  await settle()
  await page.reload({ waitUntil: 'load' })
  await expect('cold offline boot paints the cached shell', async () => {
    await page.waitForSelector('.topbar', { timeout: 15_000 })
    const text = await page.textContent('body')
    if (!text.includes('missy')) throw new Error('shell missing')
  })
  await context.setOffline(false)

  await expect('no page errors through the whole run', async () => {
    if (pageErrors.length > 0) throw new Error(pageErrors.join(' | '))
  })

  console.log(process.exitCode ? 'E2E FAILED' : 'E2E PASSED')
} catch {
  // expect() already logged the failure
} finally {
  await browser?.close().catch(() => {})
  await new Promise((resolve) => platform.close(resolve))
}
