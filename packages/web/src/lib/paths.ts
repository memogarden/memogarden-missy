/** URL is the state carrier (visual-interaction handbook §2): every view maps
 *  to a path that survives refresh, and deep links land directly in the
 *  thread. The server's SPA fallback serves the shell for all of these. */

export type Route =
  | { view: 'list' }
  | { view: 'log'; uuid: string }
  | { view: 'message'; uuid: string }
  | { view: 'search'; q: string }

export function parseRoute(pathname: string, search?: string): Route {
  const log = /^\/log\/([^/]+)\/?$/.exec(pathname)
  if (log) return { view: 'log', uuid: decodeURIComponent(log[1]) }
  const msg = /^\/message\/([^/]+)\/?$/.exec(pathname)
  if (msg) return { view: 'message', uuid: decodeURIComponent(msg[1]) }
  if (pathname === '/search') {
    return { view: 'search', q: new URLSearchParams(search ?? '').get('q') ?? '' }
  }
  return { view: 'list' }
}

export function logUrl(uuid: string): string {
  return `/log/${encodeURIComponent(uuid)}`
}

export function messageUrl(uuid: string): string {
  return `/message/${encodeURIComponent(uuid)}`
}

export function searchUrl(q: string): string {
  return `/search?q=${encodeURIComponent(q)}`
}
