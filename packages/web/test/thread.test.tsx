import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { buildTimeline, Thread } from '../src/components/Thread.js'
import type { MessageFact } from '../src/lib/missy.js'

function fact(overrides: Partial<MessageFact> = {}): MessageFact {
  return {
    uuid: 'soil_m1',
    type: 'Message',
    data: { sender: 'Kai', channel: 'Garden Chat', body: 'morning walk?' },
    metadata: { source: 'whatsapp', wa_chat_jid: 'Garden Chat' },
    realized_at: '2026-12-08T10:30:00Z',
    ...overrides,
  }
}

const log = {
  uuid: 'core_c1',
  data: { title: 'Garden Chat', chat: 'Garden Chat', chat_type: 'direct', source: 'whatsapp' },
}

const baseProps = {
  chatKey: 'Garden Chat',
  log,
  loading: false,
  error: null as string | null,
  messages: [] as MessageFact[],
  total: 0,
  onBack: () => {},
}

describe('buildTimeline', () => {
  it('inserts day separators when the day changes and sender labels on change', () => {
    const messages = [
      fact({ uuid: 'a', realized_at: '2026-12-08T10:30:00Z' }),
      fact({ uuid: 'b', realized_at: '2026-12-08T10:31:00Z' }),
      fact({ uuid: 'c', data: { sender: 'Noor' }, realized_at: '2026-12-08T10:32:00Z' }),
      fact({ uuid: 'd', realized_at: '2026-12-09T09:00:00Z' }),
    ]
    const rows = buildTimeline(messages)
    expect(rows.filter((r) => r.kind === 'day').map((r) => r.label)).toEqual(['2026-12-08', '2026-12-09'])
    const senders = rows.filter((r) => r.kind === 'msg').map((r) => r.showSender)
    expect(senders).toEqual([true, false, true, true])
  })

  it('classifies system rows, hides their sender label, and resets the anchor after them (R2/R6)', () => {
    const messages = [
      fact({
        uuid: 'sys',
        data: { sender: '', body: '+65 9123 4567 joined from the community', message_type: 'system' },
        metadata: { kind: 'system' },
        realized_at: '2026-12-08T10:31:00Z',
      }),
      fact({ uuid: 'u1', realized_at: '2026-12-08T10:32:00Z' }),
      fact({ uuid: 'u2', realized_at: '2026-12-08T10:33:00Z' }),
    ]
    const rows = buildTimeline(messages).filter((r) => r.kind === 'msg')
    expect(rows.map((r) => r.system)).toEqual([true, false, false])
    // the event line carries no sender label; the next user row re-anchors
    // with its label even though it follows a same-sender reset
    expect(rows.map((r) => r.showSender)).toEqual([false, true, false])
  })

  it('keeps tombstone precedence: a tombstone never classifies as a system line (R1)', () => {
    const rows = buildTimeline([
      fact({
        uuid: 't',
        metadata: { kind: 'tombstone' },
        data: { sender: 'Kai', body: 'This message was deleted', message_type: 'system' },
      }),
    ]).filter((r) => r.kind === 'msg')
    expect(rows.map((r) => r.system)).toEqual([false])
    expect(rows.map((r) => r.showSender)).toEqual([true])
  })
})

describe('Thread', () => {
  it('renders the header with title, chips, and the recorded count', () => {
    render(<Thread {...baseProps} messages={[fact()]} total={1} />)
    screen.getByText('Garden Chat')
    screen.getByText('direct')
    screen.getByText('whatsapp')
    screen.getByText('1 message recorded')
  })

  it('renders a tombstone as the deleted-record copy, styled via the class', () => {
    render(
      <Thread
        {...baseProps}
        messages={[fact({ uuid: 't', metadata: { kind: 'tombstone' }, data: { body: 'This message was deleted' } })]}
        total={1}
      />,
    )
    const tomb = document.querySelector('.msg.tombstone')
    expect(tomb).not.toBeNull()
    screen.getByText('This message was deleted')
  })

  it('renders a system row as an event line — no sender label, no bubble, footer kept (R2)', () => {
    render(
      <Thread
        {...baseProps}
        messages={[
          fact({
            uuid: 'sys',
            data: { sender: '', body: '+65 9123 4567 joined from the community', message_type: 'system' },
            metadata: { kind: 'system' },
          }),
        ]}
        total={1}
      />,
    )
    const row = document.querySelector('.msg.system')
    expect(row).not.toBeNull()
    expect(row?.querySelector('.msg-sender')).toBeNull()
    expect(row?.querySelector('.msg-bubble')).toBeNull()
    // forensic viewer: the time + Details footer stays on event lines
    expect(row?.querySelector('.msg-foot')).not.toBeNull()
  })

  it('wraps user-row content — quote and body — in one bubble (R3)', () => {
    render(
      <Thread
        {...baseProps}
        messages={[fact({ uuid: 'b', data: { body: 'reply text', quote_preview: 'earlier message' } })]}
        total={1}
      />,
    )
    const bubble = document.querySelector('.msg-bubble')
    expect(bubble).not.toBeNull()
    expect(bubble?.querySelector('.quote')).not.toBeNull()
    expect(bubble?.querySelector('.msg-body')).not.toBeNull()
  })

  it('marks unknown senders with the unknown treatment (R4)', () => {
    render(
      <Thread {...baseProps} messages={[fact({ uuid: 'u', data: { body: 'hello — anyone here?' } })]} total={1} />,
    )
    const label = document.querySelector('.msg-sender.unknown')
    expect(label).not.toBeNull()
    expect(label?.textContent).toBe('unknown')
  })

  it('tags audio/sticker/location/image/file kinds with a lowercase chip (R5)', () => {
    render(
      <Thread
        {...baseProps}
        messages={[fact({ uuid: 'a', metadata: { kind: 'audio' }, data: { body: '' } })]}
        total={1}
      />,
    )
    expect(document.querySelector('.kind-tag')?.textContent).toBe('audio')
  })

  it('leaves text rows without a kind tag (R5)', () => {
    render(<Thread {...baseProps} messages={[fact({ uuid: 'p', metadata: { kind: 'text' } })]} total={1} />)
    expect(document.querySelector('.kind-tag')).toBeNull()
  })

  it('shows quote previews, edited tags, and as-shown times', () => {
    render(
      <Thread
        {...baseProps}
        messages={[
          fact({
            uuid: 'q',
            data: { sender: 'Kai', body: 'reply text', quote_preview: 'earlier message', sent_at: '10:58', edited: true },
          }),
        ]}
        total={1}
      />,
    )
    screen.getByText('earlier message')
    screen.getByText('10:58 · edited')
  })

  it('renders an anchor element for the deep-linked record', () => {
    render(<Thread {...baseProps} messages={[fact()]} total={1} anchor="soil_m1" />)
    expect(document.getElementById('m-soil_m1')).not.toBeNull()
  })

  it('states the truth on empty and shows the visible message count when truncated', () => {
    const { rerender } = render(<Thread {...baseProps} />)
    screen.getByText(/No messages captured for this conversation yet/)
    rerender(
      <Thread
        {...baseProps}
        messages={[fact()]}
        total={120}
      />,
    )
    screen.getByText('Showing 1 of 120 recorded messages.')
  })

  it('opens the metadata hideaway from the Details link and closes it', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          item: { uuid: 'soil_m1', type: 'Message', data: {}, metadata: { content_hash: 'abcdef1234567890' } },
          files: [],
          parents: [],
        }),
        { status: 200 },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)
    render(<Thread {...baseProps} messages={[fact()]} total={1} />)
    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    const dialog = await screen.findByRole('dialog', { name: 'Message details' })
    expect(dialog.textContent).toContain('abcdef123456')
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/v1/items/soil_m1')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    vi.unstubAllGlobals()
  })
})
