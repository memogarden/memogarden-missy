import { render, screen } from '@testing-library/react'
import App from '../src/App.js'

describe('App shell', () => {
  it('renders the login card when signed out', () => {
    localStorage.removeItem('access_token')
    localStorage.removeItem('user_info')
    render(<App />)
    screen.getByText('Missy')
    screen.getByRole('button', { name: 'Sign in' })
  })

  it('renders the signed-in shell when a session token exists', () => {
    localStorage.setItem('access_token', 'test-token')
    localStorage.setItem('user_info', JSON.stringify({ id: 'u1', username: 'operator', is_admin: true }))
    render(<App />)
    screen.getByText('missy')
    screen.getByRole('button', { name: 'Sign out' })
    localStorage.removeItem('access_token')
    localStorage.removeItem('user_info')
  })
})
