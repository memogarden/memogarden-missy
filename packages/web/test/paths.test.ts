/** Routing: every route is anchored under APP_BASE (/apps/missy/) on the
 *  platform; the URL builders emit the anchored form and parseRoute accepts
 *  both the anchored form (production, dev) and the bare form (legacy deep
 *  links from the old origin-root deployment, legacy tests). */
import { describe, expect, it } from 'vitest'
import { APP_BASE } from '../src/lib/base.js'
import { logUrl, messageUrl, parseRoute, searchUrl } from '../src/lib/paths.js'

describe('parseRoute — anchored form (production)', () => {
  it('parses the list view from the app root (both slash forms)', () => {
    expect(parseRoute('/apps/missy/', '')).toEqual({ view: 'list' })
    expect(parseRoute('/apps/missy', '')).toEqual({ view: 'list' })
    expect(parseRoute('/apps/missy/unknown', '')).toEqual({ view: 'list' })
  })

  it('parses a log route and decodes the uuid', () => {
    expect(parseRoute('/apps/missy/log/core_abc-123', '')).toEqual({ view: 'log', uuid: 'core_abc-123' })
  })

  it('parses a message route', () => {
    expect(parseRoute('/apps/missy/message/soil_abc-123', '')).toEqual({ view: 'message', uuid: 'soil_abc-123' })
  })

  it('parses a search route with its query', () => {
    expect(parseRoute('/apps/missy/search', '?q=hello%20there')).toEqual({ view: 'search', q: 'hello there' })
    expect(parseRoute('/apps/missy/search', '')).toEqual({ view: 'search', q: '' })
  })
})

describe('parseRoute — bare form (legacy links, dev)', () => {
  it('still routes the origin-root shapes', () => {
    expect(parseRoute('/', '')).toEqual({ view: 'list' })
    expect(parseRoute('/unknown', '')).toEqual({ view: 'list' })
    expect(parseRoute('/log/core_abc-123', '')).toEqual({ view: 'log', uuid: 'core_abc-123' })
    expect(parseRoute('/message/soil_abc-123', '')).toEqual({ view: 'message', uuid: 'soil_abc-123' })
    expect(parseRoute('/search', '?q=hello%20there')).toEqual({ view: 'search', q: 'hello there' })
  })
})

describe('url builders', () => {
  it('emit the anchored form and round-trip through parseRoute', () => {
    expect(logUrl('core_x 1')).toBe('/apps/missy/log/core_x%201')
    expect(messageUrl('soil_x')).toBe('/apps/missy/message/soil_x')
    expect(parseRoute(logUrl('core_x 1'), '')).toEqual({ view: 'log', uuid: 'core_x 1' })
    expect(parseRoute(messageUrl('soil_x'), '')).toEqual({ view: 'message', uuid: 'soil_x' })
    expect(parseRoute(searchUrl('a b').split('?')[0], searchUrl('a b').split('?')[1])).toEqual({
      view: 'search',
      q: 'a b',
    })
  })

  it('derive everything from APP_BASE', () => {
    for (const url of [logUrl('x'), messageUrl('x'), searchUrl('q')]) {
      expect(url.startsWith(APP_BASE)).toBe(true)
    }
  })
})
