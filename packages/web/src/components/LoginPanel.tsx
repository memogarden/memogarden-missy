/** The webapp-mode login form, hosted by the session-dead banner (artilab
 *  LoginPanel shape): the platform BFF session is dead (or was never
 *  established), and this is how it comes back. Credentials go straight to
 *  POST /auth/session and are never persisted — the only thing kept is the
 *  rolling csrf token cache. Non-blocking by design: the shell stays up
 *  underneath. On success it clears the banner (missy's App owns that state
 *  directly — the equivalent of artilab's store-driven resumeAfterLogin) and
 *  refreshes every view so queries re-fetch with the live session (a failing
 *  refetch re-raises the banner on its fresh 401). */
import { useState } from 'react'
import type { FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError, login } from '../lib/api'

export function LoginPanel(props: { onSignedIn: () => void }) {
  const queryClient = useQueryClient()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await login(username.trim(), password)
      props.onSignedIn()
      void queryClient.invalidateQueries()
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 401
          ? 'Invalid username or password.'
          : "Couldn't reach MemoGarden, try again.",
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="login-panel" data-testid="login-panel" onSubmit={(e) => void onSubmit(e)}>
      <label className="login-field">
        Username
        <input
          id="login-username"
          name="username"
          autoComplete="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
      </label>
      <label className="login-field">
        Password
        <input
          id="login-password"
          name="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <button className="btn primary" type="submit" disabled={busy || username.length === 0}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
      {error && (
        <span className="login-error" data-testid="login-error" role="alert">
          {error}
        </span>
      )}
    </form>
  )
}
