import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App.js'
import { ErrorBoundary } from './components/ErrorBoundary.js'
import { purgeRetiredAuthKeys } from './lib/api.js'
import { registerServiceWorker } from './lib/sw-register.js'
import './styles.css'

// Retired JWT lane: delete the stale console-session keys once at boot so a
// leftover token can never masquerade as a session (survey gotcha 8).
purgeRetiredAuthKeys()

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
      refetchOnWindowFocus: true,
    },
  },
})

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </QueryClientProvider>
  </StrictMode>,
)

// PWA installability + offline shell — prod only (Firefox requirement).
// Path-scoped registration at ${APP_BASE}sw.js; any legacy root-scoped
// missy worker is evicted first (sw-register's script-URL gate).
if (import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void registerServiceWorker()
  })
}
