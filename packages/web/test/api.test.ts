/** The platform /mg client: wire shape (URL, method, credentials, CSRF
 *  double-submit), the ok/result envelope CONTRACT (a 200 without it is a
 *  contract violation — never a success, never network-classified), all
 *  three error shapes, the session-dead raise on explicit 401s, the
 *  stale-csrf refresh-and-retry-once dance, the BFF login/introspect/logout
 *  trio, the retired-JWT key purge, and the REST helper (the served
 *  /api/v1/items inspector lane). Ported from artilab's api.test.ts. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  api,
  ApiError,
  introspect,
  isCsrfError,
  isOutageError,
  isSessionDeadError,
  isTimeoutError,
  login,
  logout,
  mg,
  MG_PATH,
  MG_TIMEOUT_MS,
  parseApiError,
  purgeRetiredAuthKeys,
} from '../src/lib/api'
import { AUTH_SESSION_PATH, CSRF_COOKIE, cachedCsrfToken, resetSessionWatch, setCachedCsrfToken, setSessionExpiredHandler } from '../src/lib/session'

function jsonResponse(body: unknown, status = 200, statusText = 'OK'): Response {
  return { status, ok: status >= 200 && status < 300, statusText, json: async () => body } as unknown as Response
}

function nonJsonResponse(status: number, statusText: string): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    statusText,
    json: async () => {
      throw new Error('not json')
    },
  } as unknown as Response
}

function setCsrfCookie(value: string): void {
  document.cookie = `${CSRF_COOKIE}=${value}`
}

function clearCsrfCookie(): void {
  document.cookie = `${CSRF_COOKIE}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`
}

const okMg = (result: unknown) => jsonResponse({ ok: true, actor: 'u', timestamp: 't', result })

beforeEach(() => {
  resetSessionWatch()
  clearCsrfCookie()
  localStorage.clear()
})

afterEach(() => {
  resetSessionWatch()
  clearCsrfCookie()
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('transport wire shape', () => {
  it('POSTs op JSON to /mg with same-origin credentials, no-store, and the csrf cookie', async () => {
    setCsrfCookie('tok-1')
    const fetchMock = vi.fn(async () => okMg({ uuid: 'core_1' }))
    vi.stubGlobal('fetch', fetchMock)

    await mg({ op: 'get', target: 'core_1' })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(MG_PATH)
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('same-origin')
    expect(init.cache).toBe('no-store')
    expect(init.signal).toBeDefined() // the 60s abort guard
    expect(MG_TIMEOUT_MS).toBe(60_000)
    expect(init.headers).toMatchObject({ 'content-type': 'application/json', 'X-MG-CSRF': 'tok-1' })
    expect(JSON.parse(String(init.body))).toEqual({ op: 'get', target: 'core_1' })
  })

  it('omits X-MG-CSRF when no token is available (cookie absent, cache empty)', async () => {
    const fetchMock = vi.fn(async () => okMg({}))
    vi.stubGlobal('fetch', fetchMock)
    await mg({ op: 'get', target: 'core_1' })
    expect((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers).not.toHaveProperty('X-MG-CSRF')
  })

  it('falls back to the cached csrf token when the cookie is briefly absent', async () => {
    // login caches the token; the cookie then disappears (renewal race)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ user: { id: 'u1', username: 'me', is_admin: false }, csrf_token: 'cached-tok' })),
    )
    await login('me', 'pw')
    clearCsrfCookie()

    const fetchMock = vi.fn(async () => okMg({}))
    vi.stubGlobal('fetch', fetchMock)
    await mg({ op: 'get', target: 'core_1' })
    expect((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toMatchObject({
      'X-MG-CSRF': 'cached-tok',
    })
  })
})

describe('envelope contract + error shapes', () => {
  it('unwraps ok:true envelopes to result', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => okMg({ uuid: 'core_r1', data: { tags: ['a'] } })))
    const result = await mg<{ uuid: string }>({ op: 'get', target: 'core_r1' })
    expect(result.uuid).toBe('core_r1')
  })

  it('parses semantic errors: {ok:false, error:{type,message}} on an HTTP error status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ ok: false, error: { type: 'validation_error', message: 'bad op' } }, 400)),
    )
    await expect(mg({ op: 'get', target: 'core_1' })).rejects.toMatchObject({
      name: 'ApiError',
      status: 400,
      code: 'http',
      message: 'bad op',
    })
  })

  it('parses before_request errors: {error:{type,message,details:{code}}} without ok', async () => {
    const handler = vi.fn()
    setSessionExpiredHandler(handler)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(
          { error: { type: 'AuthenticationError', message: 'sign in required', details: { code: 'missing_auth' } } },
          401,
        ),
      ),
    )
    await expect(mg({ op: 'get', target: 'core_1' })).rejects.toMatchObject({
      status: 401,
      code: 'missing_auth',
      message: 'sign in required',
    })
    expect(handler).toHaveBeenCalledTimes(1) // explicit 401 → session-dead raise
  })

  it('falls back to "<status> <statusText>", code http, on non-JSON / empty bodies', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => nonJsonResponse(502, 'Bad Gateway')))
    await expect(mg({ op: 'get', target: 'core_1' })).rejects.toMatchObject({
      status: 502,
      code: 'http',
      message: '502 Bad Gateway',
    })
  })

  it('reads a top-level code when error carries none', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: { type: 'X', message: 'm' }, code: 'weird' }, 400)),
    )
    await expect(mg({ op: 'get', target: 'core_1' })).rejects.toMatchObject({ status: 400, code: 'weird' })
  })

  it('ok:false on a 200 is an mg-level failure carrying the semantic error identity', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ ok: false, error: { type: 'not_found', message: 'no such record' } }, 200),
      ),
    )
    await expect(mg({ op: 'get', target: 'core_none' })).rejects.toMatchObject({
      status: 200,
      code: 'not_found',
      message: 'no such record',
      contractViolation: false,
    })
  })

  it('a 200 WITHOUT the {ok,...} envelope is a CONTRACT violation — never a success, never network-classified', async () => {
    const handler = vi.fn()
    setSessionExpiredHandler(handler)
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ results: [] }, 200)))
    const err = await mg({ op: 'query' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    const apiErr = err as ApiError
    expect(apiErr.contractViolation).toBe(true)
    expect(apiErr.code).toBe('contract_violation')
    expect(apiErr.status).toBe(200)
    // never classified as session-dead (a mangled answer must surface)
    expect(isSessionDeadError(apiErr)).toBe(false)
    expect(handler).not.toHaveBeenCalled()
  })

  it('a non-JSON 200 is also a contract violation (parseApiError keeps it visible)', async () => {
    const err = parseApiError(null, nonJsonResponse(200, 'OK'))
    expect(err.code).toBe('http')
    expect(err.status).toBe(200)
  })
})

describe('stale-csrf refresh + retry-once', () => {
  const csrfErrorBody = { error: { type: 'PermissionDenied', message: 'csrf', details: { code: 'csrf_failed' } } }
  const sessionOk = jsonResponse({ user: { id: 'u1', username: 'me', is_admin: false }, csrf_token: 'fresh' })

  it('refreshes the token via GET /auth/session and retries ONCE on 403 csrf_failed', async () => {
    let step = 0
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      step++
      if (String(url) === '/auth/session') return sessionOk
      return step === 1 ? jsonResponse(csrfErrorBody, 403, 'Forbidden') : okMg({})
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(mg({ op: 'get', target: 'core_1' })).resolves.toEqual({})
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual([MG_PATH, '/auth/session', MG_PATH])
    // the retry carried the refreshed token
    const retryInit = fetchMock.mock.calls[2] as unknown as [string, RequestInit]
    expect(retryInit[1].headers).toMatchObject({ 'X-MG-CSRF': 'fresh' })
  })

  it('does not retry a second time when the retry also 403s', async () => {
    let mgCalls = 0
    let sessionCalls = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request) => {
        if (String(url) === '/auth/session') {
          sessionCalls++
          return sessionOk
        }
        mgCalls++
        return jsonResponse(csrfErrorBody, 403, 'Forbidden')
      }),
    )

    await expect(mg({ op: 'get', target: 'core_1' })).rejects.toMatchObject({ status: 403, code: 'csrf_failed' })
    expect(mgCalls).toBe(2)
    expect(sessionCalls).toBe(1)
  })

  it('rethrows the original error when the refresh yields no token', async () => {
    let mgCalls = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request) => {
        if (String(url) === '/auth/session') {
          return jsonResponse({ user: { id: 'u1', username: 'me', is_admin: false } }, 200) // no csrf_token
        }
        mgCalls++
        return mgCalls === 1 ? jsonResponse(csrfErrorBody, 403, 'Forbidden') : okMg({})
      }),
    )

    await expect(mg({ op: 'get', target: 'core_1' })).rejects.toMatchObject({ status: 403, code: 'csrf_failed' })
    expect(mgCalls).toBe(1) // no retry without a token
  })
})

describe('BFF login + introspect + logout', () => {
  it('login POSTs credentials to /auth/session and caches the csrf token', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ message: 'signed in', user: { id: 'u1', username: 'me', is_admin: false }, csrf_token: 'tok' }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const info = await login('me', 'pw')
    expect(info.csrf_token).toBe('tok')
    expect(info.user).toMatchObject({ username: 'me' })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/auth/session')
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('same-origin')
    expect(JSON.parse(String(init.body))).toEqual({ username: 'me', password: 'pw' })

    // the cached token rides the next /mg POST
    const mgMock = vi.fn(async () => okMg({}))
    vi.stubGlobal('fetch', mgMock)
    await mg({ op: 'get', target: 'x' })
    expect((mgMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toMatchObject({
      'X-MG-CSRF': 'tok',
    })
  })

  it("login's 401 (bad credentials) does NOT raise the session-dead handler", async () => {
    const handler = vi.fn()
    setSessionExpiredHandler(handler)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(
          {
            error: {
              type: 'AuthenticationError',
              message: 'Invalid username or password',
              details: { code: 'invalid_credentials' },
            },
          },
          401,
        ),
      ),
    )
    await expect(login('me', 'wrong')).rejects.toMatchObject({
      name: 'ApiError',
      status: 401,
      message: 'Invalid username or password',
    })
    expect(handler).not.toHaveBeenCalled()
  })

  it('login network failure stays a TypeError (the panel maps it to its own line)', async () => {
    const handler = vi.fn()
    setSessionExpiredHandler(handler)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url) === '/auth/session' && init?.method === 'POST') {
          throw new TypeError('Failed to fetch') // the login POST never left
        }
        return jsonResponse(
          { error: { type: 'AuthenticationError', message: 'no session', details: { code: 'invalid_session' } } },
          401,
        ) // the probe: the platform says dead
      }),
    )
    await expect(login('me', 'pw')).rejects.toBeInstanceOf(TypeError)
    // the probe still runs (dead session) and raises the banner lane
    await vi.waitFor(() => expect(handler).toHaveBeenCalled())
  })

  it('introspect GETs /auth/session and caches the csrf token', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ user: { id: 'u1', username: 'me', is_admin: true }, csrf_token: 'fresh' }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const info = await introspect()
    expect(info.user).toMatchObject({ id: 'u1', username: 'me' })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/auth/session')
    expect(init.method).toBe('GET')
    expect(init.credentials).toBe('same-origin')
    expect(cachedCsrfToken()).toBe('fresh')
  })

  it('logout DELETEs /auth/session with the csrf double-submit and drops the cached token', async () => {
    setCsrfCookie('tok-out')
    setCachedCsrfToken('cached-out')
    const fetchMock = vi.fn(async () => jsonResponse({ message: 'Logged out' }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(logout()).resolves.toBeUndefined()

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(AUTH_SESSION_PATH)
    expect(init.method).toBe('DELETE')
    expect(init.credentials).toBe('same-origin')
    expect(init.headers).toMatchObject({ 'X-MG-CSRF': 'tok-out' })
    // the cached token is dropped (the live cookie still reads until the
    // server's expired Set-Cookie lands — the cookie always wins)
    clearCsrfCookie()
    expect(cachedCsrfToken()).toBeNull()
  })

  it('logout re-raises on failure (401/403 propagate — the cookie is still live)', async () => {
    setCsrfCookie('tok-out')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(
          { error: { type: 'PermissionDenied', message: 'csrf', details: { code: 'csrf_failed' } } },
          403,
        ),
      ),
    )
    await expect(logout()).rejects.toMatchObject({ status: 403, code: 'csrf_failed' })
  })
})

describe('network-level failures', () => {
  it('routes TypeErrors through watchForAuthDeath (probe verdict raises the handler)', async () => {
    const handler = vi.fn()
    setSessionExpiredHandler(handler)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request) => {
        if (String(url) === '/auth/session') {
          return jsonResponse(
            { error: { type: 'AuthenticationError', message: 'no session', details: { code: 'invalid_session' } } },
            401,
          )
        }
        throw new TypeError('Failed to fetch')
      }),
    )
    await expect(mg({ op: 'get', target: 'core_1' })).rejects.toBeInstanceOf(TypeError)
    expect(handler).toHaveBeenCalledTimes(1)
  })
})

describe('REST helper for the served items lane (api)', () => {
  it('GETs the inspector path with no auth header and parses the body', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ item: { uuid: 'soil_1' }, files: [], parents: [] }))
    vi.stubGlobal('fetch', fetchMock)
    const body = await api<{ item: { uuid: string } }>('/api/v1/items/soil_1')
    expect(body.item.uuid).toBe('soil_1')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/v1/items/soil_1')
    expect(init.headers).toBeUndefined()
    expect(init.credentials).toBe('same-origin')
  })

  it('raises session-dead on a 401 and passes other errors through classified', async () => {
    const handler = vi.fn()
    setSessionExpiredHandler(handler)
    const fetchMock = vi.fn(async () =>
      jsonResponse({ error: { type: 'AuthenticationError', message: 'expired', details: { code: 'session_expired' } } }, 401),
    )
    vi.stubGlobal('fetch', fetchMock)
    await expect(api('/api/v1/items/soil_1')).rejects.toMatchObject({ status: 401, code: 'session_expired' })
    expect(handler).toHaveBeenCalledTimes(1)
  })
})

describe('retired JWT lane purge', () => {
  it('purgeRetiredAuthKeys deletes the stale console keys and nothing else', () => {
    localStorage.setItem('access_token', 'jwt-stale')
    localStorage.setItem('user_info', '{"id":"u1"}')
    localStorage.setItem('theme', 'dark')
    purgeRetiredAuthKeys()
    expect(localStorage.getItem('access_token')).toBeNull()
    expect(localStorage.getItem('user_info')).toBeNull()
    expect(localStorage.getItem('theme')).toBe('dark')
  })

  it('survives unavailable storage', () => {
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('quota')
    })
    expect(() => purgeRetiredAuthKeys()).not.toThrow()
  })
})

describe('ApiError helpers', () => {
  it('isSessionDeadError keys on a 401 ApiError', () => {
    expect(isSessionDeadError(new ApiError('dead', 401, 'missing_auth'))).toBe(true)
    expect(isSessionDeadError(new ApiError('no', 403, 'csrf_failed'))).toBe(false)
    expect(isSessionDeadError(new TypeError('network'))).toBe(false)
  })

  it('isCsrfError keys on a 403 with the csrf_failed code', () => {
    expect(isCsrfError(new ApiError('stale', 403, 'csrf_failed'))).toBe(true)
    expect(isCsrfError(new ApiError('denied', 403, 'permission_denied'))).toBe(false)
    expect(isCsrfError(new ApiError('dead', 401, 'missing_auth'))).toBe(false)
  })

  it('isTimeoutError + isOutageError classify TimeoutError/AbortError DOMExceptions by name', () => {
    const timeoutErr = new DOMException('The operation timed out.', 'TimeoutError')
    const abortErr = new DOMException('The operation was aborted.', 'AbortError')
    const namedTimeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' })
    const netErr = new TypeError('Failed to fetch')
    const apiErr = new ApiError('server error', 500)

    expect(isTimeoutError(timeoutErr)).toBe(true)
    expect(isTimeoutError(abortErr)).toBe(true)
    expect(isTimeoutError(namedTimeout)).toBe(true)
    expect(isTimeoutError(netErr)).toBe(false)
    expect(isTimeoutError(apiErr)).toBe(false)
    expect(isTimeoutError(null)).toBe(false)

    expect(isOutageError(timeoutErr)).toBe(true)
    expect(isOutageError(abortErr)).toBe(true)
    expect(isOutageError(netErr)).toBe(true)
    expect(isOutageError(apiErr)).toBe(false)
    expect(isOutageError(new Error('generic'))).toBe(false)
  })
})
