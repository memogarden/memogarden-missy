import { describe, expect, it } from 'vitest'
import { isProxied, parseUpstream } from '../src/proxy.js'
import { startMockUpstream, startTestServe, stopServe } from './helpers.js'

describe('parseUpstream', () => {
  it('defaults to the production API', () => {
    expect(parseUpstream(undefined)).toEqual({ host: '127.0.0.1', port: 8600 })
  })
  it('parses host:port', () => {
    expect(parseUpstream('localhost:9999')).toEqual({ host: 'localhost', port: 9999 })
  })
  it('rejects garbage', () => {
    expect(() => parseUpstream('no-port')).toThrow()
    expect(() => parseUpstream(':1234')).toThrow()
    expect(() => parseUpstream('h:0')).toThrow()
  })
})

describe('isProxied', () => {
  it('proxies the MemoGarden API verbs', () => {
    expect(isProxied('/mg')).toBe(true)
    expect(isProxied('/api/v1/artifacts')).toBe(true)
    expect(isProxied('/auth/login')).toBe(true)
  })
  it('keeps the shell local', () => {
    expect(isProxied('/')).toBe(false)
    expect(isProxied('/a/core_123')).toBe(false)
    expect(isProxied('/health')).toBe(false)
    expect(isProxied('/apis')).toBe(false) // prefix must be segment-aligned
    expect(isProxied('/management')).toBe(false)
  })
})

describe('proxyRequest via serve', () => {
  it('forwards authorization + method + path verbatim', async () => {
    let seen: { auth?: string; url?: string; method?: string } = {}
    const upstream = await startMockUpstream((req) => {
      seen = { auth: req.headers.authorization as string, url: req.url, method: req.method }
      return { status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from('{"artifacts":[]}') }
    })
    const serve = await startTestServe({ upstream: `127.0.0.1:${upstream.port}` })
    try {
      const res = await fetch(`http://127.0.0.1:${serve.port}/api/v1/artifacts?limit=5`, {
        headers: { authorization: 'Bearer test-jwt' },
      })
      expect(res.status).toBe(200)
      expect(await res.text()).toBe('{"artifacts":[]}')
      expect(seen.auth).toBe('Bearer test-jwt')
      expect(seen.url).toBe('/api/v1/artifacts?limit=5')
      expect(seen.method).toBe('GET')
    } finally {
      await stopServe(serve)
      await upstream.close()
    }
  })

  it('streams POST /mg JSON bodies both ways', async () => {
    let seenBody = ''
    let seenCt = ''
    const upstream = await startMockUpstream((req) => {
      seenBody = req.body.toString('utf8')
      seenCt = req.headers['content-type'] as string
      return { status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from('{"ok":true,"result":{}}') }
    })
    const serve = await startTestServe({ upstream: `127.0.0.1:${upstream.port}` })
    try {
      const res = await fetch(`http://127.0.0.1:${serve.port}/mg`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer t' },
        body: JSON.stringify({ op: 'edit', target: 'core_x', set: { doc_class: 'bill' } }),
      })
      expect(res.status).toBe(200)
      expect(seenCt).toBe('application/json')
      expect(JSON.parse(seenBody)).toEqual({ op: 'edit', target: 'core_x', set: { doc_class: 'bill' } })
    } finally {
      await stopServe(serve)
      await upstream.close()
    }
  })

  it('passes upstream status codes + binary bodies through (PDF)', async () => {
    const pdf = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]) // %PDF-1.4
    const upstream = await startMockUpstream(() => ({
      status: 200,
      headers: { 'content-type': 'application/pdf', 'content-length': String(pdf.length) },
      body: pdf,
    }))
    const serve = await startTestServe({ upstream: `127.0.0.1:${upstream.port}` })
    try {
      const res = await fetch(`http://127.0.0.1:${serve.port}/api/v1/artifacts/core_x/file`, {
        headers: { authorization: 'Bearer t' },
      })
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('application/pdf')
      expect(Buffer.from(await res.arrayBuffer()).equals(pdf)).toBe(true)
    } finally {
      await stopServe(serve)
      await upstream.close()
    }
  })

  it('answers 502 when the upstream is unreachable', async () => {
    const serve = await startTestServe({ upstream: '127.0.0.1:1' }) // port 1: nothing listens
    try {
      const res = await fetch(`http://127.0.0.1:${serve.port}/mg`, { method: 'POST', body: '{}' })
      expect(res.status).toBe(502)
      const body = (await res.json()) as { ok: boolean; code: string }
      expect(body.ok).toBe(false)
      expect(body.code).toBe('bad_gateway')
    } finally {
      await stopServe(serve)
    }
  })

  it('forwards upstream error statuses verbatim (401 envelope)', async () => {
    const upstream = await startMockUpstream(() => ({
      status: 401,
      headers: { 'content-type': 'application/json' },
      body: Buffer.from('{"error":{"type":"AuthenticationError","message":"bad credentials"}}'),
    }))
    const serve = await startTestServe({ upstream: `127.0.0.1:${upstream.port}` })
    try {
      const res = await fetch(`http://127.0.0.1:${serve.port}/auth/login`, { method: 'POST', body: '{}' })
      expect(res.status).toBe(401)
      expect((await res.json()).error.type).toBe('AuthenticationError')
    } finally {
      await stopServe(serve)
      await upstream.close()
    }
  })
})
