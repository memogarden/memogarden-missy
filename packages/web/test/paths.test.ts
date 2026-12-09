import { describe, expect, it } from 'vitest'
import { logUrl, messageUrl, parseRoute, searchUrl } from '../src/lib/paths.js'

describe('parseRoute', () => {
  it('parses the list view from /', () => {
    expect(parseRoute('/', '')).toEqual({ view: 'list' })
    expect(parseRoute('/unknown', '')).toEqual({ view: 'list' })
  })

  it('parses a log route and decodes the uuid', () => {
    expect(parseRoute('/log/core_abc-123', '')).toEqual({ view: 'log', uuid: 'core_abc-123' })
  })

  it('parses a message route', () => {
    expect(parseRoute('/message/soil_abc-123', '')).toEqual({ view: 'message', uuid: 'soil_abc-123' })
  })

  it('parses a search route with its query', () => {
    expect(parseRoute('/search', '?q=hello%20there')).toEqual({ view: 'search', q: 'hello there' })
    expect(parseRoute('/search', '')).toEqual({ view: 'search', q: '' })
  })
})

describe('url builders', () => {
  it('round-trip through parseRoute', () => {
    expect(parseRoute(logUrl('core_x 1'), '')).toEqual({ view: 'log', uuid: 'core_x 1' })
    expect(parseRoute(messageUrl('soil_x'), '')).toEqual({ view: 'message', uuid: 'soil_x' })
    expect(parseRoute('/search', searchUrl('a b').split('?')[1])).toEqual({ view: 'search', q: 'a b' })
  })
})
