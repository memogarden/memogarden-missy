import { useEffect, type ReactNode } from 'react'

/** Native metadata hideaway (visual-interaction handbook §1.1): key
 *  information stays on the row, full metadata opens behind a dialog. Esc +
 *  backdrop + explicit Close; no JS modal library. Rendered with the `open`
 *  attribute (not showModal) so jsdom tests see the content too. */
export function MetaDialog(props: {
  title: string
  open: boolean
  onClose: () => void
  rows: Array<[string, ReactNode]>
}) {
  useEffect(() => {
    if (!props.open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') props.onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [props.open, props.onClose])

  if (!props.open) return null
  return (
    <div
      className="dialog-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose()
      }}
    >
      <dialog className="meta-dialog" open aria-label={props.title}>
        <header className="meta-dialog-head">
          <h2>{props.title}</h2>
          <button className="text-btn" onClick={props.onClose}>
            Close
          </button>
        </header>
        <dl className="meta-rows">
          {props.rows.map(([k, v]) => (
            <div className="meta-row" key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </dialog>
    </div>
  )
}
