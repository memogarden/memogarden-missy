import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
}

interface State {
  error: Error | null
}

/** Top-level crash guard: a render-time exception must never leave a blank
 *  page. Offers a reload — the offline shell (service worker) repaints from
 *  cache, so a crash during a bad fetch can't lock the reader out. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('missy crashed:', error, info.componentStack)
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="crash" role="alert">
        <p>missy hit an unexpected error.</p>
        <pre className="crash-detail">{this.state.error.message}</pre>
        <button className="text-btn" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    )
  }
}
