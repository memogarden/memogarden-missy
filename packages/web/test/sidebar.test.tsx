/** Conversation-sidebar UX (shell directive): on thread views the
 *  conversation list stays visible beside the transcript — two-pane on
 *  desktop (≥820px), collapsible via the ☰ shell toggle with the collapsed
 *  choice surviving in-app navigation; on mobile the sidebar is collapsed by
 *  default and the toggle opens it as a drawer whose dismissal (backdrop or
 *  conversation selection) resets to the viewport default. The list and
 *  search views keep their full-width behavior.
 *
 *  jsdom has no layout engine, so matchMedia is stubbed per test to pin the
 *  viewport class (the suite's stubGlobal pattern); the real media-query
 *  presentation is proven by scripts/e2e-offline.mjs. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../src/App.js'
import { APP_BASE } from '../src/lib/base.js'
import { CSRF_COOKIE, resetSessionWatch } from '../src/lib/session.js'
import type { ConversationLog, MessageFact } from '../src/lib/missy.js'

function jsonResponse(body: unknown, status = 200): Response {
  return { status, ok: status >= 200 && status < 300, statusText: 'OK', json: async () => body } as unknown as Response
}

const okMg = (result: unknown) => jsonResponse({ ok: true, actor: 'u', timestamp: 't', result })

const logs: ConversationLog[] = [
  { uuid: 'core_c1', data: { title: 'Garden Chat', chat: 'Garden Chat', chat_type: 'direct', source: 'whatsapp' } },
  { uuid: 'core_c2', data: { title: 'NYJC Choir', chat: 'NYJC Choir', chat_type: 'group', source: 'whatsapp' } },
]

const msg = (uuid: string, realized_at: string): MessageFact => ({
  uuid,
  type: 'Message',
  data: { sender: 'Kai', channel: 'Garden Chat', body: `body of ${uuid}` },
  metadata: { source: 'whatsapp', wa_chat_jid: 'Garden Chat' },
  realized_at,
})

const messages: MessageFact[] = [msg('soil_m1', '2026-12-08T10:30:00Z'), msg('soil_m2', '2026-12-08T10:31:00Z')]

interface MgOp {
  op: string
  target_type?: string
  type?: string
  filters?: Record<string, string>
  target?: string
}

/** The /mg lane: entity queries (the list + findLogByChat), fact queries
 *  (the thread + captured counts), gets (deep-link resolution), search. */
function stubMg(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url) !== '/mg') {
        return jsonResponse({ error: { type: 'AuthenticationError', message: 'sign in required' } }, 401)
      }
      const op = JSON.parse(String(init?.body ?? '{}')) as MgOp
      if (op.op === 'query' && op.target_type === 'entity' && op.type === 'ConversationLog') {
        const chat = op.filters?.chat
        const hits = chat ? logs.filter((l) => l.data.chat === chat) : logs
        return okMg(chat ? { results: hits } : { results: hits, total: hits.length })
      }
      if (op.op === 'query' && op.target_type === 'fact' && op.type === 'Message') {
        const chat = op.filters?.['metadata.wa_chat_jid']
        const hits = chat ? messages.filter((m) => m.metadata.wa_chat_jid === chat) : messages
        return okMg({ results: hits, total: hits.length })
      }
      if (op.op === 'get') {
        const log = logs.find((l) => l.uuid === op.target)
        if (log) return okMg(log)
        const m = messages.find((x) => x.uuid === op.target)
        if (m) return okMg(m)
        return jsonResponse({ ok: false, error: { type: 'not_found', message: `no such record ${op.target}` } }, 404)
      }
      if (op.op === 'search') return okMg({ results: [], count: 0 })
      return jsonResponse({ ok: false, error: { type: 'unknown_op', message: op.op } }, 400)
    }),
  )
}

/** Pin the viewport class jsdom cannot express (no layout, no real
 *  matchMedia): desktop answers the ≥820px query, mobile does not. */
function stubViewport(width: 'desktop' | 'mobile'): void {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: width === 'desktop' })))
}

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

function at(path: string): void {
  window.history.replaceState(null, '', path)
}

const appEl = (): HTMLElement => document.querySelector('.app') as HTMLElement
const toggle = () => screen.getByRole('button', { name: 'Toggle conversation list' })

/** The thread pane has painted (distinct from the sidebar row of the same chat). */
async function threadPainted(title: string): Promise<void> {
  await waitFor(() => expect(document.querySelector('.thread-title')?.textContent).toContain(title))
}

beforeEach(() => {
  resetSessionWatch()
  localStorage.clear()
  sessionStorage.clear()
  document.cookie = `${CSRF_COOKIE}=banner-tok`
})

afterEach(() => {
  resetSessionWatch()
  localStorage.clear()
  document.cookie = `${CSRF_COOKIE}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  at('/')
})

describe('conversation sidebar — thread views', () => {
  it('desktop deep link renders sidebar and thread together (two-pane, expanded default)', async () => {
    stubViewport('desktop')
    stubMg()
    at(`${APP_BASE}log/core_c1`)
    renderApp()
    await threadPainted('Garden Chat')
    // both panes at once: the sidebar heading AND the thread title
    screen.getByRole('heading', { name: /Conversations/ })
    screen.getByRole('button', { name: /NYJC Choir/ }) // a second conversation is reachable
    // expanded is the VIEWPORT default — no explicit preference recorded
    expect(appEl().dataset.view).toBe('content')
    expect(appEl().dataset.sidebar).toBeUndefined()
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
  })

  it('the toggle collapses and re-expands the sidebar (desktop)', async () => {
    stubViewport('desktop')
    stubMg()
    at(`${APP_BASE}log/core_c1`)
    renderApp()
    await threadPainted('Garden Chat')
    fireEvent.click(toggle())
    expect(appEl().dataset.sidebar).toBe('closed')
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle())
    expect(appEl().dataset.sidebar).toBe('open')
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
  })

  it('a collapsed sidebar survives in-app navigation (desktop)', async () => {
    stubViewport('desktop')
    stubMg()
    at(`${APP_BASE}log/core_c1`)
    renderApp()
    await threadPainted('Garden Chat')
    fireEvent.click(toggle())
    expect(appEl().dataset.sidebar).toBe('closed')
    // back to the list, then open another conversation
    fireEvent.click(screen.getByRole('button', { name: 'Back to conversations' }))
    fireEvent.click(screen.getByRole('button', { name: /NYJC Choir/ }))
    await threadPainted('NYJC Choir')
    expect(window.location.pathname).toBe(`${APP_BASE}log/core_c2`)
    expect(appEl().dataset.sidebar).toBe('closed')
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
  })

  it('mobile defaults to collapsed; the toggle opens the drawer', async () => {
    stubViewport('mobile')
    stubMg()
    at(`${APP_BASE}log/core_c1`)
    renderApp()
    await threadPainted('Garden Chat')
    // collapsed is the VIEWPORT default — no explicit preference recorded
    expect(appEl().dataset.sidebar).toBeUndefined()
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    // the dismissal surface rides along, revealed by CSS only while open
    expect(document.querySelector('.drawer-backdrop')).not.toBeNull()
    fireEvent.click(toggle())
    expect(appEl().dataset.sidebar).toBe('open')
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
  })

  it('mobile: selecting a conversation from the drawer navigates and closes it', async () => {
    stubViewport('mobile')
    stubMg()
    at(`${APP_BASE}log/core_c1`)
    renderApp()
    await threadPainted('Garden Chat')
    fireEvent.click(toggle())
    expect(appEl().dataset.sidebar).toBe('open')
    // picking another conversation navigates AND dismisses the drawer —
    // back to the no-preference state, whose mobile default is collapsed
    fireEvent.click(screen.getByRole('button', { name: /NYJC Choir/ }))
    await threadPainted('NYJC Choir')
    expect(window.location.pathname).toBe(`${APP_BASE}log/core_c2`)
    expect(appEl().dataset.sidebar).toBeUndefined()
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
  })
})

describe('conversation sidebar — non-thread views keep their behavior', () => {
  it('the list view is the full-width page: no toggle, no sidebar state', async () => {
    stubViewport('desktop')
    stubMg()
    at(APP_BASE)
    renderApp()
    await waitFor(() => screen.getByRole('button', { name: /Garden Chat/ }))
    screen.getByText('Select a conversation record.')
    expect(appEl().dataset.view).toBe('list')
    expect(appEl().dataset.sidebar).toBeUndefined()
    expect(screen.queryByRole('button', { name: 'Toggle conversation list' })).toBeNull()
    expect(document.querySelector('.drawer-backdrop')).toBeNull()
  })

  it('the search view stays full-width: no toggle, no sidebar state', async () => {
    stubViewport('desktop')
    stubMg()
    at(`${APP_BASE}search?q=walk`)
    renderApp()
    await waitFor(() => screen.getByRole('heading', { name: /Search/ }))
    expect(appEl().dataset.view).toBe('search')
    expect(appEl().dataset.sidebar).toBeUndefined()
    expect(screen.queryByRole('button', { name: 'Toggle conversation list' })).toBeNull()
    expect(document.querySelector('.drawer-backdrop')).toBeNull()
  })
})
