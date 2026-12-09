/** Provision the Cloudflare Access apps for missy.ngjunsiang.me (billy 2026-12-02 pattern).
 *
 * Prereq: an operator-minted scoped API token (`Access: Apps and Policies` Edit,
 * short expiry) — passed as --token <path> (file, 0600). Deleted after use per
 * the delete-on-sight rule (see ~/sysinfo/incidents/2026-12-02-billy-deploy.md).
 *
 * Order (Access-first): this script runs BEFORE the DNS route / ingress rule.
 * It creates, idempotently:
 *   1. `missy`            — missy.ngjunsiang.me, self-hosted, 168h, launcher-visible
 *                           + policy `Missy Auth`: Allow ngjunsiang@gmail.com
 *   2. `missy pwa install assets /manifest.webmanifest` — 24h, launcher-hidden
 *                           + policy `bypass-install-assets`: Bypass Everyone
 *   3. `missy pwa install assets /icons/*`              — same shape as 2
 * Gotchas carried from artilab/billy: bypass apps reject inline policies and
 * `no_duration` — create app first, then POST the policy app-scoped; session
 * duration defaults to 24h (the live family value).
 *
 * Prints the main app's aud (== the `kid=` for the Access login URL) as JSON.
 */
import { readFileSync, readdirSync } from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'

const args = process.argv.slice(2)
const tokenIdx = args.indexOf('--token')
const tokenPath = tokenIdx >= 0 ? args[tokenIdx + 1] : path.join(os.homedir(), '.cloudflared', 'missy-api-key')
const BASE_HOST = 'missy.ngjunsiang.me'
const OPERATOR_EMAIL = 'ngjunsiang@gmail.com'

const token = readFileSync(tokenPath, 'utf8').trim()
const api = 'https://api.cloudflare.com/client/v4'
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }

// The account id comes from the tunnel credential — the token deliberately has
// no Account:Read, and /accounts returns a documented silent-empty success.
const credFile = readdirSync(path.join(os.homedir(), '.cloudflared')).find((f) => f.endsWith('.json'))
const cred = JSON.parse(readFileSync(path.join(os.homedir(), '.cloudflared', credFile), 'utf8'))
const accountId = cred.AccountTag
if (!accountId) throw new Error(`no AccountTag in tunnel credential ${credFile}`)

async function call(method, urlPath, body) {
  const res = await fetch(`${api}/accounts/${accountId}${urlPath}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const json = await res.json()
  if (!json.success) {
    throw new Error(`${method} ${urlPath} failed: ${JSON.stringify(json.errors)}`)
  }
  return json.result
}

// 1 — verify the token with a known non-empty read (silent-empty trap, artilab
// 2026-11-28: /accounts lists empty on success even when it means nothing).
const existing = await call('GET', '/access/apps')
if (!Array.isArray(existing) || existing.length === 0) {
  throw new Error('token read of existing Access apps came back EMPTY — token scope wrong or silent-empty trap; not proceeding')
}
console.log(`token verified — ${existing.length} existing Access apps`)

const mine = existing.filter((a) => typeof a.domain === 'string' && a.domain.startsWith(BASE_HOST))
if (mine.length > 0) {
  console.log('missy apps already exist — nothing to do:')
  for (const app of mine) console.log(`  ${app.name}  ${app.domain}  id=${app.id}  aud=${app.aud}`)
  process.exit(0)
}

// 2 — main app (app first, then its app-scoped Allow policy)
const main = await call('POST', '/access/apps', {
  name: 'missy',
  domain: BASE_HOST,
  type: 'self_hosted',
  session_duration: '168h',
  app_launcher_visible: true,
  auto_redirect: false,
})
await call('POST', `/access/apps/${main.id}/policies`, {
  name: 'Missy Auth',
  decision: 'allow',
  include: [{ email: { email: OPERATOR_EMAIL } }],
})
console.log(`main app created  id=${main.id}  aud=${main.aud}`)

// 3 — WebAPK install bypasses (Chrome fetches manifest+icons without cookies)
const bypasses = []
for (const suffix of ['/manifest.webmanifest', '/icons/*']) {
  const app = await call('POST', '/access/apps', {
    name: `missy pwa install assets ${suffix}`,
    domain: `${BASE_HOST}${suffix}`,
    type: 'self_hosted',
    app_launcher_visible: false,
  })
  await call('POST', `/access/apps/${app.id}/policies`, {
    name: 'bypass-install-assets',
    decision: 'bypass',
    include: [{ everyone: {} }],
  })
  bypasses.push({ name: app.name, id: app.id })
  console.log(`bypass created    id=${app.id}  ${suffix}`)
}

// 4 — hand the kid (= aud) back for baking into sw.js + session.ts
console.log('\nPROVISIONED ' + JSON.stringify({ mainId: main.id, aud: main.aud, bypasses }))
