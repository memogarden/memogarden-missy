/** Hand-rolled routing — four routes don't justify a router (artilab/tada
 *  precedent). URL is the state carrier (visual-interaction handbook §2):
 *  every view maps to a path that survives refresh, and deep links land
 *  directly in the thread.
 *
 *  Every route is anchored under APP_BASE (/apps/missy/) on the platform
 *  origin. The platform has NO SPA fallback under /apps/<slug>/ (send_from_directory
 *  404s extension-less paths), so deep links like /apps/missy/log/<uuid> must
 *  be real paths the browser can open directly — once the path-scoped worker
 *  is installed its non-OK navigation fallback serves the cached shell
 *  (artilab shape). parseRoute accepts the anchored form (production, dev
 *  server) and tolerates the bare form (legacy deep links from the old
 *  origin-root deployment + legacy tests); the URL builders always emit the
 *  anchored form. */
import { APP_BASE } from './base.js'

export type Route =
  | { view: 'list' }
  | { view: 'log'; uuid: string }
  | { view: 'message'; uuid: string }
  | { view: 'search'; q: string }

export function parseRoute(pathname: string, search?: string): Route {
  // Strip the app prefix: '/apps/missy/log/x' → '/log/x'. The
  // no-trailing-slash form of the app root also maps to the list.
  let p = pathname
  if (p === APP_BASE || p === APP_BASE.slice(0, -1)) p = '/'
  else if (p.startsWith(APP_BASE)) p = p.slice(APP_BASE.length - 1)
  const log = /^\/log\/([^/]+)\/?$/.exec(p)
  if (log) return { view: 'log', uuid: decodeURIComponent(log[1]) }
  const msg = /^\/message\/([^/]+)\/?$/.exec(p)
  if (msg) return { view: 'message', uuid: decodeURIComponent(msg[1]) }
  if (p === '/search') {
    return { view: 'search', q: new URLSearchParams(search ?? '').get('q') ?? '' }
  }
  return { view: 'list' }
}

export function logUrl(uuid: string): string {
  return `${APP_BASE}log/${encodeURIComponent(uuid)}`
}

export function messageUrl(uuid: string): string {
  return `${APP_BASE}message/${encodeURIComponent(uuid)}`
}

export function searchUrl(q: string): string {
  return `${APP_BASE}search?q=${encodeURIComponent(q)}`
}
