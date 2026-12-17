import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { missyPrecache, swBuildHashPlugin } from './precache-plugin.js'
import { APP_BASE } from './src/lib/base.js'

// The MemoGarden platform serves the built app at /apps/missy/ (client-
// platform spec §11.2); base re-anchors every bundled asset URL and the dev
// server paths alike. Single source of truth: src/lib/base.ts. The old
// per-app backend's /health dev proxy is gone with that server's deployment.
//
// Dev proxy: point MISSY_DEV_API at a SCRATCH platform instance (e.g.
// http://127.0.0.1:17400 — never a production port) to proxy the platform
// paths /mg, /auth and the served /api/v1/items inspector lane to it; unset
// means NO proxy at all, so a bare `vite` can never reach production.
// changeOrigin stays OFF deliberately: the platform's same-origin check
// compares the request Host with the browser's Origin header, so the Host
// must be preserved — a dev server opened at http://localhost:5173 then
// passes both the platform Host allowlist and the Origin check.
export default defineConfig({
  base: APP_BASE,
  plugins: [react(), missyPrecache(), swBuildHashPlugin()],
  server: process.env.MISSY_DEV_API
    ? {
        proxy: {
          '/mg': process.env.MISSY_DEV_API,
          '/auth': process.env.MISSY_DEV_API,
          '/api': process.env.MISSY_DEV_API,
        },
      }
    : {},
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./test/setup.ts'],
  },
})
