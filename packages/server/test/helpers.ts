/** Test helpers — an ephemeral mock of the MemoGarden API + a client fetch. */
import { createServer, type Server } from 'node:http'
import { startServe, type ServeHandle } from '../src/serve.js'

export interface MockUpstream {
  port: number
  close(): Promise<void>
}

/** Mock API that records the last request (method, path, headers, body) and
 *  answers from a handler. */
export async function startMockUpstream(
  handler: (req: {
    method: string | undefined
    url: string | undefined
    headers: Record<string, string | string[] | undefined>
    body: Buffer
  }) => { status: number; headers?: Record<string, string>; body: Buffer | string },
): Promise<MockUpstream> {
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const answer = handler({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: Buffer.concat(chunks),
      })
      res.writeHead(answer.status, answer.headers ?? {})
      res.end(answer.body)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    port: (server.address() as { port: number }).port,
    close: () => new Promise((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  }
}

export async function startTestServe(opts: { webDist?: string; upstream: string }): Promise<ServeHandle> {
  return startServe({ port: 0, webDist: opts.webDist, upstream: opts.upstream })
}

export async function stopServe(handle: ServeHandle): Promise<void> {
  await handle.close()
}
