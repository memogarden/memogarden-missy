import { useCallback, useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { LoginPanel } from './components/LoginPanel.js'
import { LogList } from './components/LogList.js'
import { SearchResults } from './components/SearchResults.js'
import { Thread } from './components/Thread.js'
import { APP_BASE } from './lib/base.js'
import { fetchCapturedCounts, findLogByChat, getLog, getMessage, listLogs, listMessages, searchMessages, type ConversationLog } from './lib/missy.js'
import { parseRoute, searchUrl, type Route } from './lib/paths.js'
import { authSessionDead, setSessionExpiredHandler } from './lib/session.js'
import { logout } from './lib/api.js'

/** URL is the state carrier — derive the view from location on every pop. */
function currentRoute(): Route {
  return parseRoute(window.location.pathname, window.location.search)
}

function statusError(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** Re-probe throttle for the session-expired pause (focus/visibility/online)
 *  — artilab's cadence. */
const AUTH_REPROBE_MS = 5_000

/** Conversation sidebar (shell directive): on thread views the conversation
 *  list stays visible beside the transcript. Expanded by default on desktop
 *  (≥820px — the same breakpoint as the CSS), collapsed by default on mobile
 *  where an opened list overlays the thread as a drawer. The user's toggle
 *  is view state only — it must NOT enter the URL (paths.ts stays the state
 *  carrier) and is not persisted; media queries own the no-preference
 *  default. matchMedia-less environments (jsdom) take the collapsed default;
 *  real browsers always answer. */
type SidebarPref = 'open' | 'closed'
const DESKTOP_SIDEBAR_QUERY = '(min-width: 820px)'

function viewportWantsSidebar(): boolean {
  return window.matchMedia?.(DESKTOP_SIDEBAR_QUERY).matches === true
}

export default function App() {
  const queryClient = useQueryClient()
  const [route, setRoute] = useState<Route>(currentRoute)
  const [sessionExpired, setSessionExpired] = useState(false)
  // null = no explicit preference yet — the viewport default applies (§ above)
  const [sidebarPref, setSidebarPref] = useState<SidebarPref | null>(null)
  const [theme, setTheme] = useState<'light' | 'dark' | null>(() => {
    try {
      const v = localStorage.getItem('theme')
      return v === 'light' || v === 'dark' ? v : null
    } catch {
      return null
    }
  })
  const lastAuthProbeRef = useRef(0)

  useEffect(() => {
    const onPop = () => setRoute(currentRoute())
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // BFF session lane: ANY api-layer session-dead raise (a query's 401, the
  // logout clearing, a network death the probe classifies) lands here — the
  // session-dead banner hosts the login panel. Never navigates away.
  useEffect(() => {
    setSessionExpiredHandler(() => setSessionExpired(true))
    return () => setSessionExpiredHandler(null)
  }, [])

  // Focus/visibility/online while the pause is known: re-probe /auth/session
  // (throttled) — signing in HERE (the banner panel) or in another tab clears
  // the pause automatically. A probe that cannot classify (outage) keeps it.
  useEffect(() => {
    if (!sessionExpired) return
    const reprobe = async (): Promise<void> => {
      const now = Date.now()
      if (now - lastAuthProbeRef.current < AUTH_REPROBE_MS) return
      lastAuthProbeRef.current = now
      if (await authSessionDead()) return // still dead — the banner stays
      setSessionExpired(false)
      void queryClient.invalidateQueries()
    }
    const onFocus = () => void reprobe()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reprobe()
    }
    const onOnline = () => void reprobe()
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    return () => {
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
    }
  }, [sessionExpired, queryClient])

  // Theme: system by default, visible toggle persists an override (§1.3).
  useEffect(() => {
    try {
      if (theme) localStorage.setItem('theme', theme)
      else localStorage.removeItem('theme')
    } catch {
      /* private mode — session-only theme */
    }
    if (theme) document.documentElement.dataset.theme = theme
    else delete document.documentElement.dataset.theme
  }, [theme])

  const navigate = useCallback((to: string) => {
    window.history.pushState(null, '', to)
    setRoute(currentRoute())
  }, [])

  const onLogout = useCallback(() => {
    // DELETE /auth/session clears the cookies server-side; the invalidated
    // queries then 401, which raises the session-dead banner (login panel).
    void logout().finally(() => void queryClient.invalidateQueries())
  }, [queryClient])

  // Sidebar controls (thread views only). Effective state = the user's
  // preference when set, else the viewport default; the toggle flips it,
  // while backdrop dismissal / conversation selection reset to the default —
  // closing a mobile drawer must not dictate a desktop collapse. The
  // preference survives in-app navigation (session lifetime, not persisted).
  const isThread = route.view === 'log' || route.view === 'message'
  const sidebarOpen = sidebarPref ? sidebarPref === 'open' : isThread && viewportWantsSidebar()
  const toggleSidebar = useCallback(() => {
    setSidebarPref((sidebarPref ?? (viewportWantsSidebar() ? 'open' : 'closed')) === 'open' ? 'closed' : 'open')
  }, [sidebarPref])
  const dismissSidebar = useCallback(() => setSidebarPref(null), [])
  const openFromSidebar = useCallback(
    (url: string) => {
      navigate(url)
      setSidebarPref(null) // selecting a conversation closes the mobile drawer
    },
    [navigate],
  )

  const view = route.view === 'list' ? 'list' : route.view === 'search' ? 'search' : 'content'

  return (
    <div
      className="app"
      data-view={view}
      data-sidebar={isThread && sidebarPref ? sidebarPref : undefined}
    >
      <header className="topbar">
        {isThread && (
          <button
            type="button"
            className="text-btn sidebar-toggle"
            onClick={toggleSidebar}
            aria-expanded={sidebarOpen}
            aria-controls="app-sidebar"
            aria-label="Toggle conversation list"
          >
            ☰
          </button>
        )}
        <span className="brand-mark" aria-hidden>
          🌿
        </span>
        <span className="brand">missy</span>
        <span className="topbar-spacer" />
        <button
          className="text-btn"
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          aria-label="Toggle dark mode"
        >
          {theme === 'dark' || (theme === null && window.matchMedia?.('(prefers-color-scheme: dark)').matches)
            ? '☀︎'
            : '☾'}
        </button>
        <button className="text-btn" onClick={onLogout}>
          Sign out
        </button>
      </header>

      {sessionExpired && (
        <div className="session-banner" data-kind="auth" role="alert">
          <span>Sign in to MemoGarden{typeof navigator !== 'undefined' && navigator.onLine === false ? ' — offline, showing saved data.' : '.'}</span>
          <LoginPanel onSignedIn={() => setSessionExpired(false)} />
        </div>
      )}

      {/* The conversation list IS the page on `/` and stays beside the
        * transcript on thread views (two-pane desktop / drawer mobile); the
        * search view keeps its own full-width behavior. */}
      {(route.view === 'list' || isThread) && (
        <ListRoute onOpen={isThread ? openFromSidebar : navigate} onSearch={(q) => navigate(searchUrl(q))} />
      )}

      {route.view === 'search' && (
        <SearchRoute q={route.q} onOpen={navigate} onBack={() => navigate(APP_BASE)} />
      )}

      {route.view === 'log' && <LogRoute uuid={route.uuid} onBack={() => navigate(APP_BASE)} />}

      {route.view === 'message' && <MessageRoute uuid={route.uuid} onBack={() => navigate(APP_BASE)} />}

      {route.view === 'list' && (
        <div className="content-empty">
          <p className="muted">Select a conversation record.</p>
        </div>
      )}

      {/* Drawer dismissal surface — present on thread views, revealed by CSS
        * only while the mobile drawer is open ([data-sidebar='open']). */}
      {isThread && <div className="drawer-backdrop" onClick={dismissSidebar} aria-hidden="true" />}
    </div>
  )
}

function ListRoute(props: { onOpen: (url: string) => void; onSearch: (q: string) => void }) {
  const query = useQuery({ queryKey: ['logs'], queryFn: () => listLogs() })
  // Which chats actually have captured records (only ~1 in 7 do — the
  // provider drains capture-session chats). Non-blocking: the list paints
  // first, chips land when the page-walk finishes (sessionStorage-cached).
  const captured = useQuery({
    queryKey: ['capturedChats'],
    queryFn: fetchCapturedCounts,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: 1,
  })
  return (
    <LogList
      logs={query.data?.logs ?? []}
      total={query.data?.total ?? 0}
      loading={query.isPending}
      error={query.error ? statusError(query.error) : null}
      capturedCounts={captured.data ?? null}
      onOpen={props.onOpen}
      onSearch={props.onSearch}
    />
  )
}

function SearchRoute(props: { q: string; onOpen: (url: string) => void; onBack: () => void }) {
  const query = useQuery({
    queryKey: ['search', props.q],
    queryFn: () => searchMessages(props.q),
    enabled: props.q.trim() !== '',
  })
  return (
    <SearchResults
      q={props.q}
      hits={query.data ?? []}
      loading={query.isPending}
      error={query.error ? statusError(query.error) : null}
      onOpen={props.onOpen}
      onBack={props.onBack}
    />
  )
}

function ThreadView(props: {
  chatKey: string
  log: ConversationLog | null
  anchor?: string
  onBack: () => void
}) {
  const query = useQuery({
    queryKey: ['thread', props.chatKey],
    queryFn: () => listMessages(props.chatKey),
    enabled: props.chatKey !== '',
  })
  return (
    <Thread
      chatKey={props.chatKey}
      log={props.log}
      anchor={props.anchor}
      loading={props.chatKey === '' || query.isPending}
      error={query.error ? statusError(query.error) : null}
      messages={query.data?.messages ?? []}
      total={query.data?.total ?? 0}
      onBack={props.onBack}
    />
  )
}

/** A record linked by its ConversationLog uuid. */
function LogRoute(props: { uuid: string; onBack: () => void }) {
  const logQuery = useQuery({ queryKey: ['log', props.uuid], queryFn: () => getLog(props.uuid) })

  if (logQuery.isPending) return <div className="thread-pane"><p className="pane-status">Loading record…</p></div>
  if (logQuery.error || !logQuery.data?.data) {
    return (
      <div className="thread-pane">
        <p className="pane-status error" role="alert">
          This conversation record could not be loaded — it may be out of scope or no longer live.{' '}
          {logQuery.error ? statusError(logQuery.error) : ''}
        </p>
      </div>
    )
  }
  const log = logQuery.data
  const chatKey = log.data.chat || log.data.title || ''
  if (!chatKey) {
    return (
      <div className="thread-pane">
        <p className="pane-status">This record has no chat key — messages cannot be joined yet.</p>
      </div>
    )
  }
  return <ThreadView chatKey={chatKey} log={log} onBack={props.onBack} />
}

/** A record linked by its Message uuid — resolve forward to the thread and
 *  anchor at the message (the deep-link contract for single records). */
function MessageRoute(props: { uuid: string; onBack: () => void }) {
  const msgQuery = useQuery({ queryKey: ['msg', props.uuid], queryFn: () => getMessage(props.uuid) })
  const fact = msgQuery.data
  const chatKey = fact?.metadata?.wa_chat_jid || fact?.data?.channel || ''
  const logQuery = useQuery({
    queryKey: ['logByChat', chatKey],
    queryFn: () => findLogByChat(chatKey),
    enabled: chatKey !== '',
  })

  if (msgQuery.isPending) return <div className="thread-pane"><p className="pane-status">Loading record…</p></div>
  if (msgQuery.error || !fact) {
    return (
      <div className="thread-pane">
        <p className="pane-status error" role="alert">
          This message could not be loaded — it may be out of scope or superseded.{' '}
          {msgQuery.error ? statusError(msgQuery.error) : ''}
        </p>
      </div>
    )
  }
  if (!chatKey) {
    return (
      <div className="thread-pane">
        <p className="pane-status">This message has no conversation association (empty stub record).</p>
      </div>
    )
  }
  return <ThreadView chatKey={chatKey} log={logQuery.data ?? null} anchor={props.uuid} onBack={props.onBack} />
}
