/** Cloudflare Access session recovery — ported from artilab (which adapted it
 *  from readly → tada's session.ts, which survived nine versions of live
 *  dead-session failures).
 *
 * Behavior: a dead Access session NEVER auto-redirects. The API layer calls
 * `notifySessionDead()`, the app shows a non-blocking "Session expired"
 * banner, and a throttled recovery probe re-checks /health on
 * focus/visibility/online — when the probe returns `'alive'` (never
 * `'unreachable'`), the banner clears by itself. The banner's "Sign in"
 * button navigates MANUALLY (user intent); that is the only path that leaves
 * for the Access login.
 */

export type SessionProbeState = 'dead' | 'alive' | 'unreachable'

export interface SessionExpiredHandlers {
  setSessionExpiredHandler(h: ((dead: boolean) => void) | null): void
}

let handler: ((dead: boolean) => void) | null = null
let deadState = false

export function setSessionExpiredHandler(h: ((dead: boolean) => void) | null): void {
  handler = h
}

export function isSessionDead(): boolean {
  return deadState
}

export function resetSessionWatch(): void {
  handler = null
  probing = null
  deadState = false
  stopRecoveryProbe()
  lastProbeAt = 0
}

/** True when a URL points under Cloudflare's `/cdn-cgi/` namespace (e.g.
 *  same-origin Access login HTML at `/cdn-cgi/access/login/<host>`). */
export function isCdnCgiUrl(urlStr: string | undefined | null): boolean {
  if (!urlStr) return false
  try {
    const base =
      typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'http://localhost'
    const u = new URL(urlStr, base)
    return u.pathname.startsWith('/cdn-cgi/')
  } catch {
    return urlStr.includes('/cdn-cgi/')
  }
}

/** The auth-redirect signature: opaque redirect / status 0 (edge 302 with
 *  redirect:'manual'), 3xx redirect status, followed redirect, or a URL under
 *  `/cdn-cgi/`. */
export function looksLikeAuthRedirect(
  res: Pick<Response, 'status' | 'type' | 'redirected' | 'url'>,
): boolean {
  if (res.status === 0 || res.type === 'opaqueredirect') return true
  if (res.status >= 300 && res.status < 400) return true
  if (res.redirected) return true
  if (isCdnCgiUrl(res.url)) return true
  return false
}

/** Cloudflare Access login for this deployment: the APP-domain login page,
 *  which renders credentialless (the edge fills the short-lived meta param
 *  itself). The user only ever goes here by CHOICE — the session-expired
 *  banner links it; the app never auto-navigates. Keep in sync with
 *  ACCESS_LOGIN in public/sw.js. PLACEHOLDER kid= until the Access app
 *  exists — replace BOTH with the real kid= from that app. */
export const ACCESS_LOGIN_URL =
  'https://missy.ngjunsiang.me/cdn-cgi/access/login/missy.ngjunsiang.me?kid=43866c67e405980ef9be0df5330c4d5285e9b46bef14212250f4f514038b331a&redirect_url=%2F'

/** One shared probe — N failing queries must not fire N probes. */
let probing: Promise<SessionProbeState> | null = null

/** Probe `/health` with `redirect: 'manual'` and classify into three distinct
 *  states:
 *    - `'alive'`       — 2xx `/health`, not redirected, not `/cdn-cgi/`
 *    - `'dead'`        — opaqueredirect / status 0 / 3xx / redirected / `/cdn-cgi/`
 *    - `'unreachable'` — thrown network error or 5xx (tunnel/origin outage)
 *
 *  The three-state split prevents a transient network outage during recovery
 *  from falsely clearing `sessionDead`. */
export function probeSession(): Promise<SessionProbeState> {
  probing ??= (async (): Promise<SessionProbeState> => {
    try {
      const res = await fetch('/health', { redirect: 'manual', cache: 'no-store' })
      if (looksLikeAuthRedirect(res)) return 'dead'
      if (res.ok && !res.redirected && !isCdnCgiUrl(res.url)) return 'alive'
      return 'unreachable'
    } catch {
      return 'unreachable'
    }
  })().finally(() => {
    probing = null
  })
  return probing
}

/** Convenience boolean: true ONLY when `/health` positively indicates a dead
 *  CF Access session (never on `'unreachable'`). */
export async function authSessionDead(): Promise<boolean> {
  return (await probeSession()) === 'dead'
}

/** Enter dead-session state directly (called when a probe returns `'dead'` OR
 *  when `api.ts` detects a same-origin CF Access redirect on a real response). */
export function notifySessionDead(): void {
  deadState = true
  handler?.(true)
  startRecoveryProbe()
}

/** Called from the API layer when a fetch died at the network level. If the
 *  probe says the Access session is dead: raise the banner and PAUSE — no
 *  auto-redirect anymore (an offline-first app must keep its cached reads
 *  usable, and the recovery probe below re-enters the app automatically once
 *  the operator re-authenticates anywhere else in the browser). */
export function watchForAuthDeath(err: unknown): void {
  if (!(err instanceof TypeError)) return // fetch never left the app layer
  void probeSession().then((state) => {
    if (state !== 'dead') return
    notifySessionDead()
  })
}

/* ---------------- recovery probe (throttled, event-driven) ---------------- */

const PROBE_THROTTLE_MS = 5_000

let probeInstalled = false
let lastProbeAt = 0
let recoveryCleanup: (() => void) | null = null

/** While a dead session is known: probe /health on focus / visibility /
 *  online (throttled ~5s). ONLY `'alive'` clears `sessionDead` and stops
 *  probing — `'unreachable'` (network blip / tunnel down) leaves the banner up
 *  and the probe armed. Offline runs are skipped outright. */
function startRecoveryProbe(): void {
  if (probeInstalled || typeof window === 'undefined') return
  probeInstalled = true
  const probe = async (): Promise<void> => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    const now = Date.now()
    if (now - lastProbeAt < PROBE_THROTTLE_MS) return
    lastProbeAt = now
    const state = await probeSession()
    if (state === 'alive') {
      deadState = false
      stopRecoveryProbe()
      handler?.(false)
    }
  }
  const onFocus = () => void probe()
  const onVisible = () => {
    if (document.visibilityState === 'visible') void probe()
  }
  const onOnline = () => void probe()
  window.addEventListener('focus', onFocus)
  document.addEventListener('visibilitychange', onVisible)
  window.addEventListener('online', onOnline)
  recoveryCleanup = () => {
    window.removeEventListener('focus', onFocus)
    document.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('online', onOnline)
  }
}

function stopRecoveryProbe(): void {
  recoveryCleanup?.()
  recoveryCleanup = null
  probeInstalled = false
}
