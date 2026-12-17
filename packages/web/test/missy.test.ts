import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  dayLabelOf,
  excerptAround,
  fetchCapturedCounts,
  findLogByChat,
  getMessage,
  isSystemMessage,
  isTombstone,
  itemInspect,
  listLogs,
  listMessages,
  searchMessages,
  senderOf,
  timeLabelOf,
  type MessageFact,
} from '../src/lib/missy.js'

function jsonResponse(body: unknown, url = ''): Response {
  return new Response(JSON.stringify(body), { status: 200, url })
}

function fact(overrides: Partial<MessageFact> = {}): MessageFact {
  return {
    uuid: 'soil_m1',
    type: 'Message',
    data: { sender: 'Kai', channel: 'Garden Chat', body: 'hello there' },
    metadata: { source: 'whatsapp', wa_chat_jid: 'Garden Chat' },
    realized_at: '2026-12-09T10:30:00Z',
    ...overrides,
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('listLogs', () => {
  it('pages the /mg entity query until the universe is covered', async () => {
    const fetchMock = vi.fn((url, opts) => {
      const payload = JSON.parse(opts.body)
      const start = payload.start_index
      const page = start === 0 ? [1, 2].map((i) => ({ uuid: `core_c${i}`, data: { title: `Chat ${i}` } })) : []
      return Promise.resolve(jsonResponse({ ok: true, result: { results: page, total: 2 } }))
    })
    vi.stubGlobal('fetch', fetchMock)

    const { logs, total } = await listLogs()
    const first = JSON.parse(fetchMock.mock.calls[0]?.[1].body)
    expect(first).toMatchObject({ op: 'query', target_type: 'entity', type: 'ConversationLog', count: 100, start_index: 0 })
    expect(total).toBe(2)
    expect(logs.map((l) => l.data.title)).toEqual(['Chat 1', 'Chat 2'])
  })
})

describe('listMessages', () => {
  it('queries Message facts by the chat join key and sorts capture-order ascending', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        ok: true,
        result: {
          results: [
            fact({ uuid: 'soil_m2', realized_at: '2026-12-09T11:00:00Z' }),
            fact({ uuid: 'soil_m1' }),
          ],
          total: 2,
        },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const { messages, total } = await listMessages('Garden Chat')
    const payload = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string)
    expect(payload).toMatchObject({
      op: 'query',
      target_type: 'fact',
      type: 'Message',
      filters: { 'metadata.wa_chat_jid': 'Garden Chat' },
      count: 100,
      start_index: 0,
    })
    expect(total).toBe(2)
    expect(messages.map((m) => m.uuid)).toEqual(['soil_m1', 'soil_m2'])
  })
})

describe('getMessage / findLogByChat / itemInspect / searchMessages', () => {
  it('gets a fact by uuid', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true, result: fact() }))
    vi.stubGlobal('fetch', fetchMock)
    const m = await getMessage('soil_m1')
    expect(JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string)).toEqual({
      op: 'get',
      target: 'soil_m1',
    })
    expect(m.uuid).toBe('soil_m1')
  })

  it('finds the log entity for a chat key', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ ok: true, result: { results: [{ uuid: 'core_c1', data: { chat: 'Garden Chat' } }] } }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const log = await findLogByChat('Garden Chat')
    const payload = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string)
    expect(payload.filters).toEqual({ chat: 'Garden Chat' })
    expect(log?.uuid).toBe('core_c1')
  })

  it('inspects an item via the REST inspector', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ item: { uuid: 'soil_m1', type: 'Message' }, files: [], parents: [] }))
    vi.stubGlobal('fetch', fetchMock)
    const insp = await itemInspect('soil_m1')
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/v1/items/soil_m1')
    expect(insp.item.type).toBe('Message')
  })

  it('searches message bodies with the lexical strategy and keeps Message hits only', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        ok: true,
        result: {
          results: [
            { kind: 'fact', uuid: 'soil_m1', type: 'Message', data: { body: 'hello' } },
            { kind: 'fact', uuid: 'soil_e1', type: 'Email', data: { subject: 'hello' } },
            { kind: 'fact', uuid: 'soil_m2', type: 'Message', data: { body: 'hello again' } },
          ],
          count: 3,
        },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const hits = await searchMessages('hello')
    const payload = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string)
    expect(payload).toMatchObject({ op: 'search', strategy: 'lexical', coverage: 'content', target_type: 'fact' })
    expect(hits.map((h) => h.uuid)).toEqual(['soil_m1', 'soil_m2'])
  })
})

describe('fetchCapturedCounts', () => {
  it('pages all Message facts into a per-chat count map and caches per tab', async () => {
    sessionStorage.clear()
    // 101 rows over two faithful pages (server honors the requested count):
    // 99 in 'Garden Chat' + 2 in 'Other Chat'.
    const all = [
      ...Array.from({ length: 99 }, (_, i) => fact({ uuid: `g${i}` })),
      fact({ uuid: 'o1', data: { sender: 'Noor', channel: 'Other Chat' }, metadata: { wa_chat_jid: 'Other Chat' } }),
      fact({ uuid: 'o2', data: { sender: 'Noor', channel: 'Other Chat' }, metadata: { wa_chat_jid: 'Other Chat' } }),
    ]
    const fetchMock = vi.fn((url, opts) => {
      const payload = JSON.parse(opts.body)
      const start = payload.start_index ?? 0
      const count = payload.count ?? 100
      const results = all.slice(start, start + count)
      return Promise.resolve(jsonResponse({ ok: true, result: { results, total: all.length } }))
    })
    vi.stubGlobal('fetch', fetchMock)

    const counts = await fetchCapturedCounts()
    expect(fetchMock.mock.calls).toHaveLength(2) // 100 + 1
    expect(counts.get('Garden Chat')).toBe(99)
    expect(counts.get('Other Chat')).toBe(2)
    expect(counts.get('missing')).toBeUndefined()
    // second call serves from sessionStorage without any fetch
    const before = fetchMock.mock.calls.length
    const again = await fetchCapturedCounts()
    expect(fetchMock.mock.calls.length).toBe(before)
    expect(again.get('Garden Chat')).toBe(99)
    sessionStorage.clear()
  })
})

describe('display helpers', () => {
  it('senderOf prefers data.sender then wa_sender_jid then unknown', () => {
    expect(senderOf(fact())).toBe('Kai')
    expect(senderOf(fact({ data: {} }))).toBe('unknown')
    expect(senderOf(fact({ data: {}, metadata: { wa_sender_jid: 'j' } }))).toBe('j')
  })

  it('isTombstone keys on the record kind', () => {
    expect(isTombstone(fact())).toBe(false)
    expect(isTombstone(fact({ metadata: { kind: 'tombstone' } }))).toBe(true)
  })

  it('isSystemMessage reads either the collapsed type or the parser kind (R1)', () => {
    expect(isSystemMessage(fact())).toBe(false)
    expect(isSystemMessage(fact({ data: { message_type: 'system', body: 'joined from the community' } }))).toBe(true)
    expect(isSystemMessage(fact({ metadata: { kind: 'system' } }))).toBe(true)
    // a tombstone carries message_type 'system' (importer KIND_MAP) — the
    // helper alone flags it; tombstone-vs-system precedence lives at render
    expect(isSystemMessage(fact({ data: { message_type: 'system' }, metadata: { kind: 'tombstone' } }))).toBe(true)
    expect(isSystemMessage(fact({ data: { message_type: 'text' }, metadata: { kind: 'audio' } }))).toBe(false)
  })

  it('dayLabelOf uses sent_at only when it carries a date, else the capture date', () => {
    expect(dayLabelOf(fact())).toBe('2026-12-09')
    expect(dayLabelOf(fact({ data: { sent_at: '10:58' } }))).toBe('2026-12-09')
    expect(dayLabelOf(fact({ data: { sent_at: '2026-12-01 10:58' } }))).toBe('2026-12-01')
  })

  it('timeLabelOf prefers the as-shown time', () => {
    expect(timeLabelOf(fact())).toBe('10:30')
    expect(timeLabelOf(fact({ data: { sent_at: '10:58' } }))).toBe('10:58')
    expect(timeLabelOf(fact({ data: {} }))).toBe('10:30')
  })

  it('excerptAround centers on the match with ellipses', () => {
    const long = 'x'.repeat(200) + ' needle here ' + 'y'.repeat(200)
    const ex = excerptAround(long, 'needle', 10)
    expect(ex.startsWith('…')).toBe(true)
    expect(ex.endsWith('…')).toBe(true)
    expect(ex).toContain('needle here')
    expect(excerptAround('short', 'needle', 10)).toBe('short')
  })
})
