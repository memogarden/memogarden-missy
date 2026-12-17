/** Webapp-mode source guard: no file under src may reference the retired
 *  console JWT lane (localStorage token keys, header attach, the old auth
 *  login route) or the Cloudflare Access login (edge namespace + baked kid).
 *  The app talks to the platform directly now (/mg + /auth/session cookies).
 *  This is the tripwire that keeps the JWT retirement from regressing one
 *  stray import or comment at a time. Ported from artilab.
 *
 * Single sanctioned exemption: `lib/api.ts` may mention the two retired
 * STORAGE KEY NAMES — and only as removal targets (RETIRED_STORAGE_KEYS, the
 * boot-time purge). Any other use there, or any use anywhere else, fails. */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// import.meta.dirname is the real filesystem dir even under vitest's jsdom
// environment (import.meta.url there is an http URL)
const SRC_DIR = `${import.meta.dirname}/../src`

const BANNED = [
  'access_token',
  'user_info',
  'Authorization',
  'Bearer',
  '/auth/login',
  'cdn-cgi',
  '4d45bc06', // the missy Access app's kid/aud prefix (baked 12-09, retired here)
  'ACCESS_LOGIN',
]

/** api.ts's purge block is the only legitimate home of the two key names. */
const KEY_NAMES_WITH_REMOVAL_EXEMPTION = new Set(['access_token', 'user_info'])
const REMOVAL_EXEMPT_FILE = 'lib/api.ts'

function walk(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = `${dir}/${name}`
    if (statSync(p).isDirectory()) out.push(...walk(p))
    else out.push(p)
  }
  return out
}

describe('webapp-mode source guard', () => {
  it('no src file references the retired JWT / Access surfaces', () => {
    const offenders: string[] = []
    for (const file of walk(SRC_DIR)) {
      const content = readFileSync(file, 'utf8')
      const shortPath = file.slice(SRC_DIR.length + 1)
      for (const banned of BANNED) {
        if (!content.includes(banned)) continue
        if (banned && KEY_NAMES_WITH_REMOVAL_EXEMPTION.has(banned) && shortPath === REMOVAL_EXEMPT_FILE) continue
        offenders.push(`${shortPath}: ${banned}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('the removal exemption stays surgical (api.ts still bans everything else)', () => {
    const apiSource = readFileSync(`${SRC_DIR}/lib/api.ts`, 'utf8')
    for (const banned of ['Authorization', 'Bearer', '/auth/login', 'cdn-cgi', '4d45bc06', 'ACCESS_LOGIN']) {
      expect(apiSource.includes(banned), `api.ts must not contain ${banned}`).toBe(false)
    }
  })
})
