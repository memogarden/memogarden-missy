import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { missyPrecache } from './precache-plugin.js'

// Dev mode proxies the missy server (default port); in production the built
// bundle is served by `missy serve` itself — same origin, like artilab.
export default defineConfig({
  plugins: [react(), missyPrecache()],
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:7431',
      '/mg': 'http://127.0.0.1:7431',
      '/auth': 'http://127.0.0.1:7431',
      '/health': 'http://127.0.0.1:7431',
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./test/setup.ts'],
  },
})
