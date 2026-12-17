/** MemoGarden platform client — webapp mode (client-platform spec §11.2/§11.4):
 *  the app is served at `/apps/missy/` on the platform origin and talks to
 *  the platform directly — `POST /mg` for data, `/auth/session` for the BFF
 *  cookie session, and the served `/api/v1/items` lane for the Details
 *  inspector. The old console JWT lane (localStorage token + header attach +
 *  POST to the old auth route) is retired; the only session state in JS is
 *  the rolling csrf token cache (session.ts).
 *
 * Transport is `POST /mg` with the session cookie + X-MG-CSRF (double-submit;
 * see session.ts). Envelope contract (ISSUES.md #2, /mg lane): a 200 whose
 * body is not `{ok, …}` is a CONTRACT error — never a success and never
 * network-classified, so a stale cached view can never silently masquerade
 * as the live answer over it.
 */

import {
  AUTH_SESSION_PATH,
  cachedCsrfToken,
  raiseSessionDead,
  setCachedCsrfToken,
  watchForAuthDeath,
} from './session.js'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  /** True for a 2xx whose body is not the expected envelope (ISSUES.md #2):
   *  a contract drift / middlebox mangling, NOT an outage — must surface as
   *  a visible error and never take any cached/offline path. */
  readonly contractViolation: boolean

  constructor(message: string, status: number, code = 'http', contractViolation = false) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.contractViolation = contractViolation
  }
}

/** The BFF session user (GET/POST /auth/session). */
export interface SessionUser {
  id: string | number
  username: string
  is_admin: boolean
  [key: string]: unknown
}

export interface SessionInfo {
  user: SessionUser
  /** Rolling double-submit token; absent when the platform declined to
   *  renew it (the csrf cookie is the other half of the pair). */
  csrf_token?: string
}

export const MG_PATH = '/mg'
export const MG_TIMEOUT_MS = 60_000

/* --- retired JWT lane cleanup ------------------------------------------------ */

/** The retired console-session localStorage keys (30-day JWT + user blob).
 *  These two names are the ONLY sanctioned mentions left in src/ — the
 *  webapp-mode guard exempts exactly this block, and only as a removal
 *  target: boot deletes them once so a stale token can never masquerade as
 *  a session (survey gotcha 8: the same-origin cutover keeps localStorage). */
const RETIRED_STORAGE_KEYS = ['access_token', 'user_info'] as const

export function purgeRetiredAuthKeys(): void {
  for (const key of RETIRED_STORAGE_KEYS) {
    try {
      localStorage.removeItem(key)
    } catch {
      /* ignore — storage may be unavailable (private mode) */
    }
  }
}

// --- error parsing -----------------------------------------------------------

/** The error envelope comes in three shapes and this must tolerate all of
 *  them: (a) `{ok: false, error: {type, message}}` (semantic level), (b)
 *  `{error: {type, message, details: {code}}}` with no `ok` (raised from
 *  before_request — 401 AuthenticationError, 403 PermissionDenied), (c)
 *  non-JSON / empty body. Code falls out as details.code ?? error.code ??
 *  top-level code ?? 'http'. */
export function parseApiError(body: unknown, res: Response): ApiError {
  const o = body && typeof body === 'object' ? (body as Record<string, unknown>) : null
  const err =
    o && typeof o.error === 'object' && o.error !== null ? (o.error as Record<string, unknown>) : null
  const details =
    err && typeof err.details === 'object' && err.details !== null
      ? (err.details as Record<string, unknown>)
      : null
  const message = (typeof err?.message === 'string' && err.message) || `${res.status} ${res.statusText}`
  const code =
    (typeof details?.code === 'string' && details.code) ||
    (typeof err?.code === 'string' && err.code) ||
    (typeof o?.code === 'string' && o.code) ||
    'http'
  return new ApiError(message, res.status, code)
}

/** An explicit 401 from the platform — the session is dead (login time). */
export function isSessionDeadError(e: unknown): e is ApiError {
  return e instanceof ApiError && e.status === 401
}

/** 403 PermissionDenied with the csrf before_request code — the double-submit
 *  pair went stale; refresh via /auth/session and retry once. */
export function isCsrfError(e: unknown): e is ApiError {
  return e instanceof ApiError && e.status === 403 && e.code === 'csrf_failed'
}

/** True for a fetch timeout or abort rejection (`AbortSignal.timeout` emits a
 *  DOMException named `'TimeoutError'`; manual aborts emit `'AbortError'`).
 *  Classified by `name` (never `instanceof DOMException`) so Chromium,
 *  Node/undici, and jsdom all classify identically. */
export function isTimeoutError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false
  const name = (e as { name?: unknown }).name
  return name === 'TimeoutError' || name === 'AbortError'
}

/** True for a transport-level outage: network failure (`TypeError`) OR fetch
 *  timeout/abort (`TimeoutError` / `AbortError`). */
export function isOutageError(e: unknown): boolean {
  return e instanceof TypeError || isTimeoutError(e)
}

// --- transport -----------------------------------------------------------------

interface RawOpts {
  method?: 'GET' | 'POST' | 'DELETE'
  json?: unknown
  /** An explicit 401 normally raises the session-dead handler (the platform
   *  itself says the session is gone). Suppressed for the login call — a bad
   *  credentials 401 is a form error, not a dead session. */
  raiseOn401?: boolean
}

interface RawReply {
  res: Response
  body: unknown
}

async function raw(path: string, opts: RawOpts = {}): Promise<RawReply> {
  // DELETE /auth/session is unsafe (CSRF-enforced) like POST — the one
  // addition over artilab's client, for missy's Sign out button.
  const unsafe = opts.method === 'POST' || opts.method === 'DELETE'
  const headers: Record<string, string> = {}
  if (unsafe) {
    headers['content-type'] = 'application/json'
    const csrf = cachedCsrfToken()
    if (csrf) headers['X-MG-CSRF'] = csrf
  }
  let res: Response
  try {
    res = await fetch(path, {
      method: opts.method ?? 'GET',
      headers,
      body: unsafe ? JSON.stringify(opts.json ?? {}) : undefined,
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(MG_TIMEOUT_MS),
    })
  } catch (e) {
    // network-level death: offline, platform down — or a dead session, which
    // the probe detects and surfaces as the session-expired pause
    watchForAuthDeath(e)
    throw e
  }
  const body: unknown = await res.json().catch(() => null) // shape (c): non-JSON / empty
  return { res, body }
}

function throwIfHttpError(reply: RawReply, raiseOn401: boolean): void {
  if (reply.res.ok) return
  const err = parseApiError(reply.body, reply.res)
  if (err.status === 401 && raiseOn401) raiseSessionDead()
  throw err
}

/** One /mg op attempt: POST the op JSON, require the `{ok, …}` envelope on a
 *  2xx, and return `result`. An explicit 401 raises the session-dead handler. */
async function mgAttempt<T>(payload: Record<string, unknown>): Promise<T> {
  const reply = await raw(MG_PATH, { method: 'POST', json: payload })
  throwIfHttpError(reply, true)
  const env = reply.body as { ok?: unknown; result?: unknown; error?: { code?: unknown; type?: unknown; message?: unknown } } | null
  // Envelope contract (ISSUES.md #2, /mg lane): a 2xx without `{ok: boolean}`
  // is a CONTRACT violation — a success must never be faked from it, and it
  // must never classify as network-death (this takes the visible-error path).
  if (!env || typeof env !== 'object' || typeof env.ok !== 'boolean') {
    throw new ApiError(
      `${reply.res.status} ${reply.res.statusText} — response is not the /mg envelope`,
      reply.res.status,
      'contract_violation',
      true,
    )
  }
  if (env.ok !== true) {
    // mg-level logical failure on a 2xx: carry the semantic error identity as
    // code (the views classify on it).
    const mgCode =
      (typeof env.error?.code === 'string' && env.error.code) ||
      (typeof env.error?.type === 'string' && env.error.type) ||
      'mg_error'
    const mgMessage = (typeof env.error?.message === 'string' && env.error.message) || 'semantic call failed'
    throw new ApiError(mgMessage, reply.res.status, mgCode)
  }
  return env.result as T
}

/** One /mg op with the csrf stale-token dance: on `403 csrf_failed`, refresh
 *  the double-submit pair via GET /auth/session and retry ONCE. If the
 *  refresh fails or cannot yield a token, rethrow the original error. */
export async function mg<T = unknown>(payload: Record<string, unknown>): Promise<T> {
  try {
    return await mgAttempt<T>(payload)
  } catch (e) {
    if (!isCsrfError(e)) throw e
    try {
      await introspect()
    } catch {
      throw e // refresh failed (likely a dead session) — surface the original
    }
    if (!cachedCsrfToken()) throw e // refresh yielded no token — same call
    return await mgAttempt<T>(payload) // a second csrf_failed propagates: no loops
  }
}

async function sessionCall(method: 'GET' | 'POST', opts: RawOpts & { json?: unknown } = {}): Promise<SessionInfo> {
  const reply = await raw(AUTH_SESSION_PATH, { ...opts, method })
  throwIfHttpError(reply, opts.raiseOn401 ?? true)
  const info = reply.body as SessionInfo | null
  if (!info || typeof info !== 'object' || !info.user || typeof info.user !== 'object') {
    throw new ApiError(`${reply.res.status} ${reply.res.statusText}`, reply.res.status, 'http')
  }
  setCachedCsrfToken(typeof info.csrf_token === 'string' && info.csrf_token ? info.csrf_token : null)
  return info
}

/** Who am I — also the session probe and the csrf refresher (the retry path
 *  in `mg` uses the standalone fn). */
export function introspect(): Promise<SessionInfo> {
  return sessionCall('GET')
}

/** BFF login. A 401 here is BAD CREDENTIALS, not a dead session — it must
 *  not raise the session-dead handler (the panel maps it to its own line). */
export function login(username: string, password: string): Promise<SessionInfo> {
  return sessionCall('POST', { json: { username, password }, raiseOn401: false })
}

/** BFF logout — DELETE /auth/session clears both cookies server-side (the
 *  CSRF-enforced unsafe method; missy keeps its Sign out button). The csrf
 *  cache is dropped with the pair. */
export async function logout(): Promise<void> {
  const reply = await raw(AUTH_SESSION_PATH, { method: 'DELETE' })
  throwIfHttpError(reply, false)
  setCachedCsrfToken(null)
}

/** REST helper for the served `/api/v1/items` lane only (the Details
 *  inspector — session-gated on the platform surface via the transitional
 *  cookie lane; memogarden-api#110 tracks the /mg verb end-state, when it
 *  lands this lane retires). Do not add new users. No auth header: under
 *  webapp mode the session cookie rides same-origin automatically. */
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { ...options, credentials: 'same-origin', cache: 'no-store' })
  } catch (e) {
    watchForAuthDeath(e)
    throw e
  }
  const body: unknown = await res.json().catch(() => null)
  if (!res.ok) {
    const err = parseApiError(body, res)
    if (err.status === 401) raiseSessionDead()
    throw err
  }
  return body as T
}
