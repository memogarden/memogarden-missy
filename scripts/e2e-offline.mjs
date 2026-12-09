/** Playwright E2E for missy (real Chrome, scratch stack).
 *
 * Boots a SCRATCH stack on an unused port (default 17431): a fake MemoGarden
 * upstream (/auth/login + /mg + /api/v1) + `missy serve` serving the built
 * web bundle. Nothing here touches production state or services.
 *
 * Flow: build stamp + precache manifest → login (operator JWT lane) → log
 * list renders → thread renders (day separators, tombstone, quote, chips) →
 * back → search → hit deep-links to /message/<uuid> → direct deep link
 * resolves + anchors → Details hideaway → cold offline reload paints the
 * cached shell with truthful states, no crashes.
 *
 * Run from the repo root:  node scripts/e2e-offline.mjs
 */
import { createServer } from 'node:http'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(
  'file:///home/kureshii/memogarden/mg-project-studio/node_modules/playwright/index.mjs'
)

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const WEB_DIST = path.join(ROOT, 'packages', 'web', 'dist')
const PORT = Number(process.env.E2E_PORT) || 17431
const BASE = `http://127.0.0.1:${PORT}`

// --- fake MemoGarden upstream ------------------------------------------------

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
const msg = (uuid, overrides = {}) => ({
  uuid,
  type: 'Message',
  data: { sender: 'Kai', channel: 'Garden Chat', body: `body of ${uuid}`, message_type: 'text', ...overrides.data },
  metadata: { source: 'whatsapp', wa_chat_jid: 'Garden Chat', kind: 'message', ...overrides.metadata },
  realized_at: overrides.realized_at,
})
const MESSAGES = [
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

function fakeMemo() {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const json = (status, payload) => {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(payload))
      }
      if (req.method === 'POST' && url.pathname === '/auth/login') {
        return json(200, { access_token: 'e2e-token', user: { id: 'u1', username: 'operator', is_admin: true } })
      }
      if (url.pathname === '/api/v1/triage' && url.searchParams.get('entity_type') === 'ConversationLog') {
        return json(200, { scope: 'all', facts: [], entities: [log1, log2], total_facts: 0, total_entities: 2, sort: 'recent' })
      }
      const itemMatch = /^\/api\/v1\/items\/(.+)$/.exec(url.pathname)
      if (req.method === 'GET' && itemMatch) {
        const m = MESSAGES.find((x) => x.uuid === decodeURIComponent(itemMatch[1]))
        if (!m) return json(404, { error: 'item not found' })
        return json(200, {
          item: { uuid: m.uuid, type: 'Message', realized_at: m.realized_at, data: m.data, metadata: m.metadata },
          files: m.data.attachments?.length
            ? [{ uuid: 'soil_f1', type: 'File', data: { filename: m.data.attachments[0].filename }, metadata: {} }]
            : [],
          parents: [],
        })
      }
      if (req.method === 'POST' && url.pathname === '/mg') {
        const op = JSON.parse(body)
        if (op.op === 'query' && op.target_type === 'fact' && op.type === 'Message') {
          return json(200, { ok: true, result: { results: MESSAGES, total: MESSAGES.length } })
        }
        if (op.op === 'query' && op.target_type === 'entity' && op.type === 'ConversationLog') {
          if (op.filters?.chat) {
            const found = [log1, log2].find((l) => l.data.chat === op.filters.chat)
            return json(200, { ok: true, result: { results: found ? [found] : [] } })
          }
          const start = op.start_index ?? 0
          const page = [log1, log2].slice(start, start + (op.count ?? 100))
          return json(200, { ok: true, result: { results: page, total: 2 } })
        }
        if (op.op === 'get') {
          const target = String(op.target ?? '')
          const m = MESSAGES.find((x) => x.uuid === target || `soil_${x.uuid}` === target)
          if (m) return json(200, { ok: true, result: m })
          if (target === 'core_c1' || target === 'c1') return json(200, { ok: true, result: log1 })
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
          return json(200, { ok: true, result: { results: hits, count: hits.length } })
        }
        return json(200, { ok: false, error: { type: 'unknown_op', message: `unknown op ${op.op}` } })
      }
      json(404, { error: `no route ${req.method} ${url.pathname}` })
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)))
}

// --- harness ----------------------------------------------------------------

const { startServe } = await import(pathToFileUrl(path.join(ROOT, 'packages', 'server', 'dist', 'serve.js')))
function pathToFileUrl(p) {
  return `file://${p.replaceAll(path.sep, '/')}`
}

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

const mg = await fakeMemo()
const mgPort = mg.address()?.port ?? 0
let handle
let browser
try {
  handle = await startServe({ port: PORT, webDist: WEB_DIST, upstream: `127.0.0.1:${mgPort}` })
  console.log(`scratch missy serve on ${BASE} (upstream 127.0.0.1:${mgPort})`)

  browser = await chromium.launch({
    executablePath: '/usr/sbin/google-chrome-stable',
    headless: true,
  })
  const context = await browser.newContext()
  const page = await context.newPage()

  const badResponses = []
  page.on('response', (res) => {
    if (res.status() >= 400) badResponses.push(`${res.status()} ${res.url()}`)
  })
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e)))

  // 1 — build artifacts
  await expect('build hash stamped on the served worker', async () => {
    const res = await fetch(`${BASE}/sw.js`)
    const text = await res.text()
    if (!/\/\/ build: [0-9a-f]{12}\n$/.test(text)) throw new Error('sw.js missing build stamp')
    const manifest = await (await fetch(`${BASE}/precache-manifest.json`)).json()
    if (!Array.isArray(manifest.urls) || manifest.urls.length < 5) throw new Error('precache manifest too small')
  })

  // 2 — login (operator JWT lane through the dumb-pipe proxy)
  await page.goto(BASE, { waitUntil: 'load' })
  await expect('service worker activates', async () => {
    await page.evaluate(() => navigator.serviceWorker.ready)
  })
  await expect('login card renders and signs in', async () => {
    await page.waitForSelector('.login', { timeout: 15_000 })
    await page.fill('input[autocomplete="username"]', 'operator')
    await page.fill('input[autocomplete="current-password"]', 'secret')
    await page.click('button:has-text("Sign in")')
    await page.waitForSelector('.topbar', { timeout: 15_000 })
  })

  // 3 — the list
  await expect('conversation list renders from triage', async () => {
    await page.waitForSelector('.log-row:has-text("Garden Chat")', { timeout: 15_000 })
    await page.waitForSelector('.log-row:has-text("NYJC Choir")', { timeout: 15_000 })
    const count = await page.textContent('.list-header .count')
    if (!count.includes('2 records')) throw new Error(`count line: ${count}`)
  })

  // 4 — the thread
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
  })

  // 5 — the Details hideaway (on the record that carries a File). Details is
  // hover-revealed on fine pointers (handbook §1.2), so hover first — the
  // same path a real user takes.
  await expect('message Details dialog shows inspector data', async () => {
    await page.hover('.msg[data-uuid="soil_m4"]')
    await page.click('.msg[data-uuid="soil_m4"] >> text=Details')
    await page.waitForSelector('.meta-dialog', { timeout: 10_000 })
    // the inspector fetch resolves after the dialog opens — wait for its rows
    await page.waitForFunction(
      () => document.querySelector('.meta-dialog')?.textContent.includes('notebook.jpg'),
      { timeout: 10_000 },
    )
    const text = await page.textContent('.meta-dialog')
    if (!text.includes('soil_m4')) throw new Error('uuid row missing')
    await page.click('.meta-dialog-head button:has-text("Close")')
    await page.waitForSelector('.meta-dialog', { state: 'detached', timeout: 10_000 })
  })

  // 6 — search → hit → message permalink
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
    if (!(await page.url().includes('/message/soil_m1'))) throw new Error(`url: ${page.url()}`)
  })

  // 7 — direct deep link to a whole record id
  await expect('direct /message/<uuid> deep link resolves and anchors', async () => {
    await page.goto(`${BASE}/message/soil_m4`, { waitUntil: 'load' })
    await page.waitForSelector('.thread-title:has-text("Garden Chat")', { timeout: 15_000 })
    await page.waitForSelector('.msg.anchored[data-uuid="soil_m4"]', { timeout: 15_000 })
  })

  // 8 — cold offline reload: the cached shell paints (SW race), failures are
  // truthful error states, never a crash or a browser error page
  await context.setOffline(true)
  await settle()
  await page.reload({ waitUntil: 'load' })
  await expect('cold offline boot paints the cached shell', async () => {
    await page.waitForSelector('.topbar', { timeout: 15_000 })
    // the thread cannot refresh offline — a truthful error state is fine, a
    // blank pane or a crash is not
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
  await handle?.close().catch(() => {})
  await new Promise((resolve) => mg.close(resolve))
}
