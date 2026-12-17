/** App shell under the platform BFF session: no login gate any more — the
 *  shell always renders, a dead session raises the banner (hosting the
 *  LoginPanel), and signing in through the panel reloads the views. The
 *  Sign out button DELETEs /auth/session with the csrf double-submit. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../src/App.js'
import { CSRF_COOKIE, resetSessionWatch } from '../src/lib/session.js'

function jsonResponse(body: unknown, status = 200): Response {
  return { status, ok: status >= 200 && status < 300, statusText: 'OK', json: async () => body } as unknown as Response
}

const okMg = (result: unknown) => jsonResponse({ ok: true, actor: 'u', timestamp: 't', result })
const sessionOk = jsonResponse({ message: 'Logged in', user: { id: 'u1', username: 'operator', is_admin: true }, csrf_token: 'tok' })
const dead = () =>
  jsonResponse(
    { error: { type: 'AuthenticationError', message: 'sign in required', details: { code: 'missing_auth' } } },
    401,
  )

function renderApp() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  resetSessionWatch()
  localStorage.clear()
  document.cookie = `${CSRF_COOKIE}=banner-tok`
})

afterEach(() => {
  resetSessionWatch()
  localStorage.clear()
  document.cookie = `${CSRF_COOKIE}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('App shell', () => {
  it('renders the shell and the session-dead banner (hosting the login panel) when the session is dead', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => dead()))
    renderApp()
    // the shell is up immediately — no full-screen login gate
    screen.getByText('missy')
    expect(screen.queryByText('Missy')).toBeNull() // the retired login card heading
    // the 401s raise the banner with the inline login panel
    await waitFor(() => screen.getByText(/Sign in to MemoGarden/))
    screen.getByTestId('login-panel')
  })

  it('signs in through the banner panel and loads the list', async () => {
    let deadSession = true
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url) === '/auth/session' && init?.method === 'POST') {
          deadSession = false
          return sessionOk
        }
        if (String(url) === '/mg') return deadSession ? dead() : okMg({ results: [{ uuid: 'core_c1', data: { title: 'Garden Chat' } }], total: 1 })
        return dead()
      }),
    )
    renderApp()
    await waitFor(() => screen.getByTestId('login-panel'))
    fireEvent.change(screen.getByLabelText(/Username/), { target: { value: 'operator' } })
    fireEvent.change(screen.getByLabelText(/Password/), { target: { value: 'secret' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    // the invalidated queries re-fetch with the live session — the banner
    // clears and the list renders
    await waitFor(() => expect(screen.queryByTestId('login-panel')).toBeNull(), { timeout: 5_000 })
    await waitFor(() => screen.getByText('Garden Chat'))
  })

  it('Sign out DELETEs /auth/session with the csrf double-submit and returns to the banner', async () => {
    let deleted = false
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url) === '/auth/session' && init?.method === 'DELETE') {
        deleted = true
        return jsonResponse({ message: 'Logged out' })
      }
      if (String(url) === '/mg') return deleted ? dead() : okMg({ results: [], total: 0 })
      return dead()
    })
    vi.stubGlobal('fetch', fetchMock)
    renderApp()
    await waitFor(() => screen.getByRole('button', { name: 'Sign out' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(deleted).toBe(true))
    // the invalidated queries 401 again → the banner comes back
    await waitFor(() => screen.getByText(/Sign in to MemoGarden/))
    const deleteCall = fetchMock.mock.calls.find(([, init]) => init?.method === 'DELETE') as
      | [unknown, RequestInit]
      | undefined
    expect(deleteCall?.[1].headers).toMatchObject({ 'X-MG-CSRF': 'banner-tok' })
  })
})
