import { useEffect, useRef, useState } from 'react'
import { MetaDialog } from './MetaDialog.js'
import {
  dayLabelOf,
  isSystemMessage,
  isTombstone,
  senderOf,
  timeLabelOf,
  itemInspect,
  type ConversationLog,
  type ItemInspector,
  type MessageFact,
} from '../lib/missy.js'

interface TimelineRow {
  kind: 'day' | 'msg'
  label?: string
  m?: MessageFact
  showSender?: boolean
  system?: boolean
}

/** Transcript timeline: day separators when the day changes; sender labels
 *  when the sender changes (chat-app familiar model, handbook §1.11). A
 *  system event line renders without a sender label and resets the anchor,
 *  so the next user row re-anchors with its sender label (R2/R6). */
export function buildTimeline(messages: MessageFact[]): TimelineRow[] {
  const out: TimelineRow[] = []
  let lastDay = ''
  let lastSender = ''
  for (const m of messages) {
    const day = dayLabelOf(m)
    if (day !== lastDay) {
      out.push({ kind: 'day', label: day })
      lastDay = day
      lastSender = ''
    }
    // Precedence R1: tombstone > system — a tombstone fact carries
    // message_type 'system' (importer KIND_MAP) but keeps its own treatment.
    const system = !isTombstone(m) && isSystemMessage(m)
    const sender = senderOf(m)
    const showSender = !system && sender !== lastSender
    if (system) lastSender = ''
    else lastSender = sender
    out.push({ kind: 'msg', m, showSender, system })
  }
  return out
}

function shortHash(hash: string | undefined): string {
  return hash ? `${hash.slice(0, 12)}…` : '—'
}

/** R5: parser kinds that earn a visible tag chip (lowercase kind word);
 *  text/system/tombstone get none — attachment chips already carry files. */
const KIND_TAGS = new Set(['audio', 'sticker', 'location', 'image', 'file'])

function kindTagOf(m: MessageFact): string | null {
  const kind = m.metadata.kind
  return kind && KIND_TAGS.has(kind) ? kind : null
}

function filenameOf(file: { data: Record<string, unknown>; uuid: string }): string {
  const name = file.data.filename ?? file.data.name ?? file.data.title
  return typeof name === 'string' && name ? name : file.uuid
}

/** A whole conversation record — the transcript view. Read-only: like a PDF
 *  viewer, it renders what is linked, it does not originate messages. */
export function Thread(props: {
  chatKey: string
  log: ConversationLog | null
  anchor?: string
  loading: boolean
  error: string | null
  messages: MessageFact[]
  total: number
  onBack: () => void
}) {
  const [detailsUuid, setDetailsUuid] = useState<string | null>(null)
  const [inspected, setInspected] = useState<ItemInspector | null>(null)
  const [inspectError, setInspectError] = useState<string | null>(null)
  const anchoredRef = useRef<HTMLDivElement>(null)
  const didAnchor = useRef(false)

  // Deep link: scroll the anchored record into view once, after rows paint.
  useEffect(() => {
    if (!props.anchor || didAnchor.current || props.loading) return
    const el = anchoredRef.current
    if (el) {
      el.scrollIntoView({ block: 'center' })
      didAnchor.current = true
    }
  }, [props.anchor, props.loading])

  const openDetails = async (uuid: string): Promise<void> => {
    setDetailsUuid(uuid)
    setInspected(null)
    setInspectError(null)
    try {
      setInspected(await itemInspect(uuid))
    } catch (e) {
      setInspectError(e instanceof Error ? e.message : String(e))
    }
  }

  const title = props.log?.data.title || props.log?.data.chat || props.chatKey
  const details = detailsUuid ? props.messages.find((m) => m.uuid === detailsUuid) : null

  return (
    <div className="thread-pane">
      <header className="thread-header">
        <button className="text-btn back" onClick={props.onBack} aria-label="Back to conversations">
          ←
        </button>
        <div className="thread-title-wrap">
          <h1 className="thread-title">{title}</h1>
          <div className="thread-meta small muted">
            {props.log?.data.chat_type && <span className="chip">{props.log.data.chat_type}</span>}
            {props.log?.data.source && <span className="chip">{props.log.data.source}</span>}
            <span>
              {props.total} message{props.total === 1 ? '' : 's'} recorded
            </span>
          </div>
        </div>
      </header>

      {props.error && (
        <p className="pane-status error" role="alert">
          {props.error}
        </p>
      )}
      {props.loading && !props.error && <p className="pane-status">Loading messages…</p>}
      {!props.loading && !props.error && props.messages.length === 0 && (
        <p className="pane-status">
          No messages captured for this conversation yet — the WhatsApp capture drains only chats
          opened in a capture session, so most chats have no history in the garden yet.
        </p>
      )}

      <div className="thread-scroll">
        <div className="thread-body">
          {buildTimeline(props.messages).map((row, i) => {
            if (row.kind === 'day') {
              return (
                <div className="day-sep" key={`day-${i}`}>
                  <span>{row.label}</span>
                </div>
              )
            }
            const m = row.m as MessageFact
            const anchored = props.anchor === m.uuid
            const tomb = isTombstone(m)
            const system = row.system === true
            const sender = senderOf(m)
            const tag = system || tomb ? null : kindTagOf(m)
            return (
              <div
                key={m.uuid}
                id={`m-${m.uuid}`}
                ref={anchored ? anchoredRef : undefined}
                className={`msg${tomb ? ' tombstone' : ''}${system ? ' system' : ''}${anchored ? ' anchored' : ''}`}
                data-uuid={m.uuid}
              >
                {row.showSender && (
                  <div className={`msg-sender small${sender === 'unknown' ? ' unknown' : ''}`}>{sender}</div>
                )}
                {system ? (
                  // R2: a system event line — no bubble, small muted italic body.
                  <div className="msg-body">{m.data.body || ''}</div>
                ) : (
                  // R3: user rows live in a theme-aware bubble so a message's
                  // extent stays visible even without a sender label; quote
                  // block stays inside the bubble. R5: kind tag near the body.
                  <div className="msg-bubble">
                    {tag && <span className="chip kind-tag">{tag}</span>}
                    {m.data.quote_preview && <blockquote className="quote small">{m.data.quote_preview}</blockquote>}
                    <div className="msg-body">
                      {tomb ? (m.data.body || 'This message was deleted') : m.data.body || ''}
                    </div>
                  </div>
                )}
                {!tomb && Array.isArray(m.metadata.reactions) && m.metadata.reactions.length > 0 && (
                  <div className="reactions">
                    {m.metadata.reactions.map((r, ri) => {
                      const emoji = typeof r.emoji === 'string' ? r.emoji : ''
                      const count = typeof r.count === 'number' ? r.count : 0
                      return (
                        <span className="chip" key={ri}>
                          {emoji}
                          {count > 1 ? ` ×${count}` : ''}
                        </span>
                      )
                    })}
                  </div>
                )}
                {!tomb && Array.isArray(m.data.attachments) && m.data.attachments.length > 0 && (
                  <div className="attachments">
                    {m.data.attachments.map((a, ai) => {
                      const name = typeof a.filename === 'string' && a.filename ? a.filename : 'attachment'
                      return (
                        <span className="chip" key={ai}>
                          {name}
                        </span>
                      )
                    })}
                  </div>
                )}
                <div className="msg-foot small muted">
                  <button className="link-btn" onClick={() => void openDetails(m.uuid)}>
                    Details
                  </button>
                  <span className="msg-time">
                    {timeLabelOf(m)}
                    {m.data.edited ? ' · edited' : ''}
                  </span>
                </div>
              </div>
            )
          })}
          {props.total > props.messages.length && (
            <p className="pane-status muted small">
              Showing {props.messages.length} of {props.total} recorded messages.
            </p>
          )}
        </div>
      </div>

      <MetaDialog
        title="Message details"
        open={detailsUuid !== null}
        onClose={() => setDetailsUuid(null)}
        rows={[
          ['uuid', details?.uuid ?? detailsUuid],
          ['sender', details ? senderOf(details) : '—'],
          ['record kind', inspected?.item.metadata.kind ?? details?.metadata.kind ?? 'message'],
          ['sent (as shown)', inspected?.item.data.sent_at ?? details?.data.sent_at ?? '—'],
          ['captured at', inspected?.item.realized_at ?? details?.realized_at ?? '—'],
          ['content hash', shortHash(inspected?.item.metadata.content_hash ?? details?.metadata.content_hash)],
          ['tombstone of', details?.metadata.tombstone_of ?? '—'],
          ...(inspected
            ? [
                ['files', inspected.files?.length ? inspected.files.map(filenameOf).join(', ') : 'none'] as [string, string],
                ['replies to', inspected.parents?.find((p) => p.kind === 'replies_to')?.title ?? '—'] as [string, string],
              ]
            : []),
          ...(inspectError ? [['inspector', `unavailable: ${inspectError}`] as [string, string]] : []),
        ]}
      />
    </div>
  )
}
