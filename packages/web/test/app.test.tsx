import { describe, expect, it } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import App from '../src/App.js'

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

describe('App shell', () => {
  it('renders the login card when signed out', () => {
    localStorage.removeItem('access_token')
    localStorage.removeItem('user_info')
    renderApp()
    screen.getByText('Missy')
    screen.getByRole('button', { name: 'Sign in' })
  })

  it('renders the signed-in shell when a session token exists', () => {
    localStorage.setItem('access_token', 'test-token')
    localStorage.setItem('user_info', JSON.stringify({ id: 'u1', username: 'operator', is_admin: true }))
    renderApp()
    screen.getByText('missy')
    screen.getByRole('button', { name: 'Sign out' })
    localStorage.removeItem('access_token')
    localStorage.removeItem('user_info')
  })
})
