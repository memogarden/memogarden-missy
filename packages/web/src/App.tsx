import { useCallback, useState } from 'react'
import { getUser, isLoggedIn, logout, type AuthUser } from './lib/api'
import { Login } from './components/Login'

/** missy shell — console-style login gate, then the viewer. Views (log list,
 *  thread transcript, message permalinks) live in components/ and mount here
 *  under a tiny hand-rolled router (location.pathname is the state carrier —
 *  deep links must survive refresh). */
export default function App() {
  const [user, setUser] = useState<AuthUser | null>(() => (isLoggedIn() ? getUser() : null))

  const onLogout = useCallback(() => {
    logout()
    setUser(null)
  }, [])

  if (!user) return <Login onLogin={setUser} />

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand-mark" aria-hidden>
          🌿
        </span>
        <span className="brand">missy</span>
        <button className="text-btn" onClick={onLogout}>
          Sign out
        </button>
      </header>
      <main className="main">
        <p className="muted">Records load here — list and thread views land next.</p>
      </main>
    </div>
  )
}
