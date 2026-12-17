import { useState } from 'react'
import type { FormEvent } from 'react'
import type { ConversationLog } from '../lib/missy.js'
import { logUrl } from '../lib/paths.js'

/** Conversation-log list — the landing view. No dashboard (handbook §1.9):
 *  land on the working list. Rows carry title + type/source chips; chats
 *  with captured messages get a `N captured` chip (most chats have none —
 *  the provider drains only capture-session chats), and the search box rides
 *  in the header. */
export function LogList(props: {
  logs: ConversationLog[]
  total: number
  loading: boolean
  error: string | null
  capturedCounts?: Map<string, number> | null
  onOpen: (url: string) => void
  onSearch: (q: string) => void
}) {
  const [q, setQ] = useState('')

  const submit = (e: FormEvent): void => {
    e.preventDefault()
    const query = q.trim()
    if (query) props.onSearch(query)
  }

  return (
    // id anchors the shell toggle's aria-controls; only one list mounts at a
    // time (the routes are exclusive), so the id is unambiguous.
    <div className="pane-list" id="app-sidebar">
      <header className="list-header">
        <h1>
          Conversations{' '}
          <span className="count muted small">
            {props.logs.length === props.total ? `${props.total} records` : `${props.logs.length} of ${props.total}`}
          </span>
        </h1>
        <form className="search-form" role="search" onSubmit={submit}>
          <label className="small muted search-label" htmlFor="log-search">
            Search messages
          </label>
          <div className="search-row">
            <input
              id="log-search"
              type="search"
              placeholder="Search message bodies…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <button className="btn primary" type="submit" disabled={!q.trim()}>
              Search
            </button>
          </div>
        </form>
      </header>

      {props.error && (
        <p className="pane-status error" role="alert">
          {props.error}
        </p>
      )}
      {props.loading && !props.error && <p className="pane-status">Loading records…</p>}
      {!props.loading && !props.error && props.logs.length === 0 && (
        <p className="pane-status">No conversation records yet.</p>
      )}

      <ul className="log-list">
        {props.logs.map((log) => {
          const title = log.data.title || log.data.chat || log.uuid
          const joinKey = log.data.chat || log.data.title || ''
          const captured = props.capturedCounts?.get(joinKey) ?? 0
          return (
            <li key={log.uuid}>
              <button
                type="button"
                className="log-row"
                onClick={() => props.onOpen(logUrl(log.uuid))}
              >
                <span className="log-title">{title}</span>
                <span className="log-meta small muted">
                  {log.data.chat_type && <span className="chip">{log.data.chat_type}</span>}
                  {log.data.source && <span className="chip">{log.data.source}</span>}
                  {captured > 0 && <span className="chip captured">{captured} captured</span>}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      {!props.loading && props.total > props.logs.length && (
        <p className="pane-status muted small">
          Showing {props.logs.length} of {props.total} records.
        </p>
      )}
    </div>
  )
}
