import { excerptAround, type SearchHit } from '../lib/missy.js'
import { messageUrl } from '../lib/paths.js'

/** Lexical (FTS) search results over message bodies. Rows carry chat,
 *  sender, and a client-side excerpt around the match (the API returns full
 *  rows, no snippets). Clicking a hit opens the message permalink, which
 *  resolves to its thread anchored at the record. */
export function SearchResults(props: {
  q: string
  hits: SearchHit[]
  loading: boolean
  error: string | null
  onOpen: (url: string) => void
  onBack: () => void
}) {
  return (
    <div className="list-pane">
      <header className="list-header">
        <button className="text-btn back" onClick={props.onBack} aria-label="Back to conversations">
          ←
        </button>
        <h1>
          Search <span className="muted small">“{props.q}”</span>
        </h1>
      </header>

      {props.error && (
        <p className="pane-status error" role="alert">
          {props.error}
        </p>
      )}
      {props.loading && !props.error && <p className="pane-status">Searching…</p>}
      {!props.loading && !props.error && props.hits.length === 0 && (
        <p className="pane-status">No matching messages.</p>
      )}

      <ul className="result-list">
        {props.hits.map((hit) => (
          <li key={hit.uuid}>
            <button
              type="button"
              className="result-row"
              onClick={() => props.onOpen(messageUrl(hit.uuid))}
            >
              <span className="result-chat">{hit.data.channel || hit.data.sender || hit.uuid}</span>
              <span className="result-sender small muted">{hit.data.sender || 'unknown'}</span>
              <span className="result-excerpt small">
                {excerptAround(hit.data.body ?? '', props.q)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
