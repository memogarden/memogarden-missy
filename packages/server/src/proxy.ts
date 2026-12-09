/** Transparent reverse proxy — Missy's whole auth story lives here.
 *
 * The MemoGarden API has no CORS story for other origins, so the browser
 * talks to the API through this same-origin hop. The proxy is a DUMB PIPE:
 * it forwards method, path, and the auth-relevant headers verbatim and
 * streams bodies both ways. No credentials are held, injected, or logged
 * server-side — the operator JWT lives in the browser's localStorage and
 * rides every request as `Authorization: Bearer …`. (Artifact routes are
 * JWT-only by design — API keys are rejected there — so there is no
 * server-held-key lane to had here even if we wanted one.)
 */

import { request, type IncomingMessage, type ServerResponse } from 'node:http'

const PROXY_TIMEOUT_MS = 120_000 // PDF streaming + 400k-char content edits

/** Hop-by-hop and peer-identity headers we must NOT forward. */
const STRIP = new Set(['host', 'connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-authorization'])

export interface Upstream {
  host: string
  port: number
}

/** Parse an `host:port` upstream spec (default `127.0.0.1:8600`). */
export function parseUpstream(spec: string | undefined): Upstream {
  const s = spec ?? '127.0.0.1:8600'
  const idx = s.lastIndexOf(':')
  if (idx <= 0 || idx === s.length - 1) throw new Error(`invalid upstream "${s}" — expected host:port`)
  const port = Number(s.slice(idx + 1))
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`invalid upstream port in "${s}"`)
  }
  return { host: s.slice(0, idx), port }
}

/** Path prefixes the proxy forwards to the MemoGarden API; everything else
 *  is static PWA shell. */
export function isProxied(pathname: string): boolean {
  return ['/api', '/mg', '/auth'].some((p) => pathname === p || pathname.startsWith(p + '/'))
}

/** Forward the request to the upstream and pipe the answer back. Returns
 *  false if the request was already answered (connect failure → 502). */
export function proxyRequest(req: IncomingMessage, res: ServerResponse, upstream: Upstream): Promise<boolean> {
  return new Promise((resolve) => {
    const headers: Record<string, string | string[]> = {}
    for (const [name, value] of Object.entries(req.headers)) {
      if (STRIP.has(name.toLowerCase())) continue
      headers[name] = value as string | string[]
    }
    const upstreamReq = request(
      {
        host: upstream.host,
        port: upstream.port,
        method: req.method,
        path: req.url,
        headers,
        timeout: PROXY_TIMEOUT_MS,
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers)
        upstreamRes.pipe(res)
        upstreamRes.on('end', () => resolve(true))
        upstreamRes.on('error', () => {
          if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: false, error: 'upstream response failed', code: 'bad_gateway' }))
          resolve(true)
        })
      },
    )
    upstreamReq.on('timeout', () => upstreamReq.destroy(new Error('upstream timeout')))
    upstreamReq.on('error', (err) => {
      if (res.headersSent) {
        res.end()
        resolve(true)
        return
      }
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: `MemoGarden API unreachable: ${err.message}`, code: 'bad_gateway' }))
      resolve(true)
    })
    req.pipe(upstreamReq)
    req.on('error', () => upstreamReq.destroy())
  })
}
