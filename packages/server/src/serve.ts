/** missy serve — static host for the PWA bundle + transparent proxy to the
 *  MemoGarden API. One origin, loopback-only bind: on the public path
 *  Cloudflare Access gates the tunnel before anything reaches here (tada +
 *  readly precedent: the server itself stays zero-auth, and unlike readly
 *  there are no credentials in play at all — the browser's operator JWT
 *  passes through the proxy untouched).
 *
 * Route map:
 *   /health                       — probe target for the SW + session watch
 *   /api/*, /mg, /auth/*          — reverse-proxied to the MemoGarden API
 *   anything else (GET/HEAD)      — built PWA bundle, SPA fallback
 */

import { createServer, type Server, type ServerResponse } from 'node:http'
import { promises as fs } from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isProxied, parseUpstream, proxyRequest, type Upstream } from './proxy.js'
import { VERSION } from './version.js'

export const DEFAULT_PORT = 7431

export const DEFAULT_UPSTREAM = process.env.MISSY_UPSTREAM ?? '127.0.0.1:8600'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.map': 'application/json',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
}

export interface ServeHandle {
  port: number
  close(): Promise<void>
}

export interface ServeOptions {
  port?: number
  /** Built web bundle; defaults to the sibling @missy/web dist. */
  webDist?: string
  /** MemoGarden API `host:port`; defaults to MISSY_UPSTREAM or 127.0.0.1:8600. */
  upstream?: string
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

export async function startServe(opts: ServeOptions = {}): Promise<ServeHandle> {
  const upstream: Upstream = parseUpstream(opts.upstream ?? DEFAULT_UPSTREAM)
  const webDist =
    opts.webDist ??
    path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web', 'dist')

  const server: Server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')

      if (req.method === 'GET' && url.pathname === '/health') {
        return json(res, 200, { ok: true, missy: true, version: VERSION, upstream: `${upstream.host}:${upstream.port}` })
      }

      if (isProxied(url.pathname)) {
        if (req.method === 'OPTIONS') {
          // Same-origin app — preflights only ever come from dev-tooling
          // experiments. Answer directly so they never reach the API.
          res.writeHead(204, { allow: 'GET, HEAD, POST, PUT, PATCH, DELETE' })
          return res.end()
        }
        await proxyRequest(req, res, upstream)
        return
      }

      if (req.method === 'GET' || req.method === 'HEAD') {
        return await serveStatic(res, webDist, url.pathname)
      }

      res.writeHead(405, { allow: 'GET, HEAD, POST' })
      res.end()
    } catch (e) {
      json(res, 500, { ok: false, error: (e as Error).message, code: 'internal' })
    }
  })

  const port = opts.port ?? (Number(process.env.MISSY_PORT) || DEFAULT_PORT)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })

  return {
    port: (server.address() as { port: number }).port,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((e) => (e ? reject(e) : resolve()))
      }),
  }
}

async function serveStatic(res: ServerResponse, webDist: string, pathname: string): Promise<void> {
  let webDistStat
  try {
    webDistStat = await fs.stat(webDist)
  } catch {
    return json(res, 503, {
      ok: false,
      error: `web bundle not found at ${webDist} — build it with: npm run build -w @missy/web`,
    })
  }
  if (!webDistStat.isDirectory()) {
    return json(res, 503, { ok: false, error: `web bundle path is not a directory: ${webDist}` })
  }

  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '')
  let file = path.resolve(webDist, rel)
  if (!file.startsWith(webDist + path.sep) && file !== webDist) {
    return json(res, 403, { ok: false, error: 'forbidden' })
  }

  let stat = await fs.stat(file).catch(() => null)
  if (!stat || (stat.isDirectory() && !(stat = await fs.stat(path.join(file, 'index.html')).catch(() => null)))) {
    // SPA fallback for navigation-shaped paths only; a missing asset stays a 404.
    const hasExtension = path.extname(rel) !== ''
    if (hasExtension) return json(res, 404, { ok: false, error: `no such file: ${pathname}` })
    file = path.join(webDist, 'index.html')
    stat = await fs.stat(file).catch(() => null)
    if (!stat) return json(res, 404, { ok: false, error: `no such file: ${pathname}` })
  }
  const data = await fs.readFile(file)
  res.writeHead(200, {
    'content-type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
    // no-cache on EVERYTHING static: hashed /assets/* are immutable anyway,
    // and the SW + /precache-manifest.json (the offline-first shipping list
    // — see the web workspace's vite.config.ts) MUST revalidate on every
    // load or a deploy could precache stale chunks forever.
    'cache-control': 'no-cache',
  })
  res.end(data)
}
