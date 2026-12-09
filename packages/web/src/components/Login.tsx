import { useState } from 'react'
import type { FormEvent } from 'react'
import { login, ApiError, type AuthUser } from '../lib/api'

export function Login(props: { onLogin: (user: AuthUser) => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const user = await login(username.trim(), password)
      props.onLogin(user)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Login failed — network error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login-wrap">
      <form className="card login" onSubmit={(e) => void submit(e)}>
        <h1>
          <span className="brand-mark" aria-hidden>
            🌿
          </span>{' '}
          Missy
        </h1>
        <p className="muted">MemoGarden chat-log viewer — sign in with your operator credentials.</p>
        <label>
          Username
          <input
            autoFocus
            value={username}
            autoComplete="username"
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            autoComplete="current-password"
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="muted small">Session lasts 30 days (same as the operator console).</p>
      </form>
    </div>
  )
}
