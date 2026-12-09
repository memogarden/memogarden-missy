/** MemoGarden API client — every call rides the same-origin proxy the missy
 *  server provides (no CORS anywhere). Auth is the console pattern: operator
 *  username/password → 30-day JWT in localStorage → `Authorization: Bearer`.
 *  Artifact routes are JWT-only server-side, so there is no other lane. */

import { isCdnCgiUrl, notifySessionDead, watchForAuthDeath } from './session.js'

const TOKEN_KEY = 'access_token' // same key name as the console — consistency
const USER_KEY = 'user_info'

export const ACCESS_EXPIRED_TYPE = 'AccessSessionExpired'

export interface AuthUser {
  id: string
  username: string
  is_admin: boolean
  created_at?: string
}

export function getAuthToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function isLoggedIn(): boolean {
  return getAuthToken() !== null
}

export function getUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY)
    return raw ? (JSON.parse(raw) as AuthUser) : null
  } catch {
    return null
  }
}

export function clearAuth(): void {
  try {
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(USER_KEY)
  } catch {
    /* ignore */
  }
}

export class ApiError extends Error {
  status: number
  type: string

  constructor(status: number, message: string, type = 'ApiError') {
    super(message)
    this.status = status
    this.type = type
  }
}

export function isAccessExpiredError(err: unknown): boolean {
  return err instanceof ApiError && err.type === ACCESS_EXPIRED_TYPE
}

/** Detect a Cloudflare Access redirect (same-origin followed redirect to
 *  `/cdn-cgi/access/login/...` returning 200 HTML, or an opaque redirect).
 *  Notifies the dead-session handler and throws a classified `ApiError`
 *  instead of letting `res.json()` fail with a raw `SyntaxError`. */
export function assertNotAccessRedirect(res: Response): void {
  if (res.type === 'opaqueredirect' || res.status === 0 || res.redirected || isCdnCgiUrl(res.url)) {
    notifySessionDead()
    throw new ApiError(401, 'Session expired — sign in to continue.', ACCESS_EXPIRED_TYPE)
  }
}

/** Parse the API's error envelope: {error: {type, message}} (REST + /auth)
 *  or {ok: false, error: {...}} / {error: {...}} (/mg logical failures). */
async function parseError(res: Response): Promise<ApiError> {
  let message = `HTTP ${res.status}`
  let type = 'ApiError'
  try {
    const body = (await res.json()) as { error?: { type?: string; message?: string }; message?: string }
    if (body.error?.message) {
      message = body.error.message
      type = body.error.type ?? type
    } else if (typeof body.message === 'string') {
      message = body.message
    }
  } catch {
    /* non-JSON error body — keep the HTTP status text */
  }
  return new ApiError(res.status, message, type)
}

async function request(path: string, options: RequestInit = {}, auth = true): Promise<Response> {
  const headers = new Headers(options.headers)
  if (auth) {
    const token = getAuthToken()
    if (token) headers.set('Authorization', `Bearer ${token}`)
  }
  let res: Response
  try {
    res = await fetch(path, { ...options, headers })
  } catch (err) {
    watchForAuthDeath(err) // network-level death may be a dead Access session
    throw err
  }
  assertNotAccessRedirect(res)
  if (!res.ok) throw await parseError(res)
  return res
}

/** POST /auth/login — the console contract: {username, password} → JWT. */
export async function login(username: string, password: string): Promise<AuthUser> {
  let res: Response
  try {
    res = await fetch('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password }),
    })
  } catch (err) {
    watchForAuthDeath(err)
    throw err
  }
  assertNotAccessRedirect(res)
  if (!res.ok) throw await parseError(res)
  const body = (await res.json()) as { access_token: string; user: AuthUser }
  localStorage.setItem(TOKEN_KEY, body.access_token)
  localStorage.setItem(USER_KEY, JSON.stringify(body.user))
  return body.user
}

export function logout(): void {
  clearAuth()
}

/** REST call (api/v1/...). */
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await request(path, options)
  return (await res.json()) as T
}

/** Semantic API call. Validates the {ok, result|error} envelope. */
export async function mg<T = unknown>(payload: Record<string, unknown>): Promise<T> {
  const res = await request('/mg', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const body = (await res.json()) as { ok: boolean; result?: T; error?: { message?: string; type?: string } }
  if (!body.ok || body.result === undefined) {
    throw new ApiError(200, body.error?.message ?? 'semantic call failed', body.error?.type ?? 'SemanticError')
  }
  return body.result
}
