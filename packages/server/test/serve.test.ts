import { describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import { get } from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { startMockUpstream, startTestServe, stopServe } from './helpers.js'

/** Raw GET that no client-side URL normalization can clean up. */
function rawGet(port: number, requestPath: string): Promise<{ status?: number; body: string }> {
  return new Promise((resolve, reject) => {
    get({ host: '127.0.0.1', port, path: requestPath }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }))
    }).on('error', reject)
  })
}

async function makeDist(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'missy-dist-'))
  await fs.mkdir(path.join(dir, 'assets'), { recursive: true })
  await fs.mkdir(path.join(dir, 'icons'), { recursive: true })
  await fs.writeFile(path.join(dir, 'index.html'), '<!doctype html><title>shell</title>')
  await fs.writeFile(path.join(dir, 'assets', 'app-abc123.js'), 'console.log(1)')
  await fs.writeFile(path.join(dir, 'manifest.webmanifest'), '{"name":"Missy"}')
  await fs.writeFile(path.join(dir, 'icons', 'icon-192.png'), Buffer.from([0x89, 0x50]))
  await fs.writeFile(path.join(dir, 'precache-manifest.json'), '{"version":"v3","assets":["/"]}')
  return dir
}

describe('serve', () => {
  it('exposes /health', async () => {
    const upstream = await startMockUpstream(() => ({ status: 200, body: Buffer.from('') }))
    const serve = await startTestServe({ upstream: `127.0.0.1:${upstream.port}` })
    try {
      const res = await fetch(`http://127.0.0.1:${serve.port}/health`)
      expect(res.status).toBe(200)
      const body = (await res.json()) as { ok: boolean; missy: boolean }
      expect(body.ok).toBe(true)
      expect(body.missy).toBe(true)
    } finally {
      await stopServe(serve)
      await upstream.close()
    }
  })

  it('serves the shell + assets with correct types', async () => {
    const dist = await makeDist()
    const upstream = await startMockUpstream(() => ({ status: 200, body: Buffer.from('') }))
    const serve = await startTestServe({ webDist: dist, upstream: `127.0.0.1:${upstream.port}` })
    try {
      const shell = await fetch(`http://127.0.0.1:${serve.port}/`)
      expect(shell.status).toBe(200)
      expect(shell.headers.get('content-type')).toContain('text/html')
      expect(await shell.text()).toContain('shell')

      const asset = await fetch(`http://127.0.0.1:${serve.port}/assets/app-abc123.js`)
      expect(asset.headers.get('content-type')).toContain('text/javascript')

      const manifest = await fetch(`http://127.0.0.1:${serve.port}/manifest.webmanifest`)
      expect(manifest.headers.get('content-type')).toContain('manifest')

      // The offline-first shipping list must revalidate on every load, or a
      // deployed SW would precache stale chunks forever.
      const precache = await fetch(`http://127.0.0.1:${serve.port}/precache-manifest.json`)
      expect(precache.status).toBe(200)
      expect(precache.headers.get('content-type')).toContain('json')
      expect(precache.headers.get('cache-control')).toBe('no-cache')
    } finally {
      await stopServe(serve)
      await upstream.close()
      await fs.rm(dist, { recursive: true, force: true })
    }
  })

  it('SPA-falls back for navigation paths, 404s missing assets', async () => {
    const dist = await makeDist()
    const upstream = await startMockUpstream(() => ({ status: 200, body: Buffer.from('') }))
    const serve = await startTestServe({ webDist: dist, upstream: `127.0.0.1:${upstream.port}` })
    try {
      const detail = await fetch(`http://127.0.0.1:${serve.port}/a/core_deadbeef`)
      expect(detail.status).toBe(200)
      expect(await detail.text()).toContain('shell')

      const search = await fetch(`http://127.0.0.1:${serve.port}/search?q=bill`)
      expect(search.status).toBe(200)

      const missingAsset = await fetch(`http://127.0.0.1:${serve.port}/assets/nope-xyz.js`)
      expect(missingAsset.status).toBe(404)
    } finally {
      await stopServe(serve)
      await upstream.close()
      await fs.rm(dist, { recursive: true, force: true })
    }
  })

  it('refuses path traversal out of the bundle', async () => {
    const dist = await makeDist()
    const upstream = await startMockUpstream(() => ({ status: 200, body: Buffer.from('') }))
    const serve = await startTestServe({ webDist: dist, upstream: `127.0.0.1:${upstream.port}` })
    try {
      // Encoded dot-dot survives the URL parser and only becomes ".." at
      // decodeURIComponent time — exactly what the resolve guard must catch.
      const encoded = await rawGet(serve.port, '/%2e%2e%2fetc%2fpasswd')
      expect([403, 404]).toContain(encoded.status ?? 0)
      expect(encoded.body).not.toContain('root:')
      // Raw dot-dots are normalized away by the URL constructor before the
      // static layer sees them — they degrade to a harmless shell answer,
      // but must NEVER resolve to a file outside the bundle.
      const raw = await rawGet(serve.port, '/../../../../etc/passwd')
      expect(raw.body).not.toContain('root:')
    } finally {
      await stopServe(serve)
      await upstream.close()
      await fs.rm(dist, { recursive: true, force: true })
    }
  })

  it('answers 503 with guidance when the web bundle is missing', async () => {
    const upstream = await startMockUpstream(() => ({ status: 200, body: Buffer.from('') }))
    const serve = await startTestServe({ webDist: '/nonexistent-dist', upstream: `127.0.0.1:${upstream.port}` })
    try {
      const res = await fetch(`http://127.0.0.1:${serve.port}/`)
      expect(res.status).toBe(503)
      expect((await res.json()).error).toContain('@missy/web')
    } finally {
      await stopServe(serve)
      await upstream.close()
    }
  })

  it('405s non-GET/HEAD shell requests', async () => {
    const dist = await makeDist()
    const upstream = await startMockUpstream(() => ({ status: 200, body: Buffer.from('') }))
    const serve = await startTestServe({ webDist: dist, upstream: `127.0.0.1:${upstream.port}` })
    try {
      const res = await fetch(`http://127.0.0.1:${serve.port}/a/core_x`, { method: 'DELETE' })
      expect(res.status).toBe(405)
    } finally {
      await stopServe(serve)
      await upstream.close()
      await fs.rm(dist, { recursive: true, force: true })
    }
  })
})
