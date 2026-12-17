import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { LogList } from '../src/components/LogList.js'
import type { ConversationLog } from '../src/lib/missy.js'

const logs: ConversationLog[] = [
  { uuid: 'core_c1', data: { title: 'Garden Chat', chat: 'Garden Chat', chat_type: 'direct', source: 'whatsapp' } },
  { uuid: 'core_c2', data: { chat: 'NYJC Choir', chat_type: 'group', source: 'whatsapp' } },
]

const baseProps = {
  logs,
  total: 397,
  loading: false,
  error: null as string | null,
  onOpen: (url: string) => {},
  onSearch: (q: string) => {},
}

describe('LogList', () => {
  it('renders rows with titles and type/source chips', () => {
    render(<LogList {...baseProps} />)
    screen.getByText('Garden Chat')
    screen.getByText('NYJC Choir') // title falls back to chat
    screen.getByText('direct')
    screen.getByText('group')
    screen.getAllByText('whatsapp')
    screen.getByText('2 of 397') // the count line (truncated universe)
  })

  it('badges chats that have captured messages', () => {
    render(<LogList {...baseProps} capturedCounts={new Map([['Garden Chat', 16]])} />)
    screen.getByText('16 captured')
    expect(screen.queryByText('captured')).toBeNull() // un-captured chats get no chip
  })

  it('opens the linked record on click', () => {
    const onOpen = vi.fn()
    render(<LogList {...baseProps} onOpen={onOpen} />)
    fireEvent.click(screen.getByText('Garden Chat'))
    expect(onOpen).toHaveBeenCalledWith('/apps/missy/log/core_c1')
  })

  it('submits a search and states the truth when empty', () => {
    const onSearch = vi.fn()
    const { rerender } = render(<LogList {...baseProps} logs={[]} total={0} onSearch={onSearch} />)
    screen.getByText('No conversation records yet.')

    const input = screen.getByLabelText('Search messages')
    fireEvent.change(input, { target: { value: 'statement' } })
    fireEvent.submit(input.closest('form') as HTMLFormElement)
    expect(onSearch).toHaveBeenCalledWith('statement')

    rerender(<LogList {...baseProps} error="upstream 502" />)
    screen.getByRole('alert')
  })
})
