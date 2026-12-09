/** Typed access to the MemoGarden surfaces missy reads — the same APIs
 *  agents use. Auth rides the operator JWT (see api.ts). REST shapes are
 *  pinned against the API's own tests and handler returns:
 *  - GET /api/v1/triage → {entities, total_entities, ...}
 *  - POST /mg query(fact) → {results, total, start_index, count}
 *  - POST /mg search → {results: [{kind, uuid, type, data}], count, ...}
 *  - GET /api/v1/items/<uuid> → {item, files, parents, ...}
 */

import { api, mg } from './api.js'

export interface ConversationLog {
  uuid: string // core_-prefixed as returned
  type?: string
  data: LogData
  created_at?: string
  updated_at?: string
}

export interface LogData {
  source?: string // e.g. "whatsapp"
  chat?: string // natural key — the message join key (v1: display name)
  title?: string
  chat_type?: string // "direct" | "group"
  scopes?: string[]
  items?: unknown[]
}

export interface MessageFact {
  uuid: string // soil_-prefixed as returned
  type?: string
  data: MessageData
  metadata: MessageMeta
  realized_at?: string
  canonical_at?: string
}

export interface MessageData {
  sender?: string
  recipient?: string | null
  channel?: string
  message_type?: string // text | image | file | system | emoji
  in_reply_to?: string | null
  subject?: string | null
  content_type?: string
  body?: string
  sent_at?: string // as-shown on WhatsApp (may be time-only)
  edited?: boolean
  quote_preview?: string
  attachments?: Array<Record<string, unknown>>
}

export interface MessageMeta {
  source?: string
  wa_chat_jid?: string // the chat join key (v1: display name)
  wa_sender_jid?: string | null
  kind?: string // e.g. "tombstone"
  reactions?: Array<Record<string, unknown>>
  tombstone_of?: string | null
  supersedes?: string | null
  scopes?: string[]
  scanned_at?: string
  content_hash?: string
}

export interface ItemInspector {
  item: {
    uuid: string
    type: string
    realized_at?: string
    canonical_at?: string
    data: MessageData
    metadata: MessageMeta
  }
  files?: Array<{
    uuid: string
    type: string
    canonical_at?: string
    data: Record<string, unknown>
    metadata: Record<string, unknown>
  }>
  parents?: Array<{ uuid: string; kind: string; type: string; title: string }>
}

export interface SearchHit {
  kind: string
  uuid: string
  type: string
  data: MessageData & Record<string, unknown>
}

/** triage list — ConversationLog entities only (skips the Soil facts scan;
 *  the exact query the retired console Chats tab used). */
export async function listLogsViaTriage(limit = 500): Promise<{ logs: ConversationLog[]; total: number }> {
  const body = await api<{ entities?: ConversationLog[]; total_entities?: number }>(
    `/api/v1/triage?entity_type=ConversationLog&limit=${limit}&sort=recent`,
  )
  return { logs: body.entities ?? [], total: body.total_entities ?? 0 }
}

interface EntityQueryResult {
  results?: ConversationLog[]
  total?: number
}

/** The full ConversationLog universe (live rows only), newest capture first.
 *  NOT the triage queue — classified chats have left that queue, so it reads
 *  empty (live-verified 12-09); a viewer needs the whole universe. Pages the
 *  /mg entity query (max 100/page) until the total is covered. */
export async function listLogs(hardCap = 1000): Promise<{ logs: ConversationLog[]; total: number }> {
  const pageSize = 100
  const logs: ConversationLog[] = []
  let total = 0
  for (let start = 0; start < hardCap; start += pageSize) {
    const result = await mg<EntityQueryResult>({
      op: 'query',
      target_type: 'entity',
      type: 'ConversationLog',
      count: pageSize,
      start_index: start,
    })
    total = result.total ?? total
    const page = result.results ?? []
    logs.push(...page)
    if (page.length < pageSize) break
  }
  return { logs, total: total || logs.length }
}

/** All live Message facts of one chat, capture order (realized_at asc — the
 *  stable chronological order; sent_at is display truth, not sort truth).
 *  The filter is the provenance-tab canonical join (metadata.wa_chat_jid =
 *  log.chat || log.title) — it also excludes the empty-stub Message rows,
 *  which carry no metadata at all. */
export async function listMessages(
  chatKey: string,
  count = 100,
  startIndex = 0,
): Promise<{ messages: MessageFact[]; total: number }> {
  const result = await mg<{ results?: MessageFact[]; total?: number }>({
    op: 'query',
    target_type: 'fact',
    type: 'Message',
    filters: { 'metadata.wa_chat_jid': chatKey },
    count,
    start_index: startIndex,
  })
  const messages = [...(result.results ?? [])]
  messages.sort(
    (a, b) => (a.realized_at ?? '').localeCompare(b.realized_at ?? '') || a.uuid.localeCompare(b.uuid),
  )
  return { messages, total: result.total ?? messages.length }
}

/** Single fact by uuid (prefixed or bare accepted upstream). */
export async function getMessage(uuid: string): Promise<MessageFact> {
  return mg<MessageFact>({ op: 'get', target: uuid })
}

/** Single entity by uuid. */
export async function getLog(uuid: string): Promise<ConversationLog> {
  return mg<ConversationLog>({ op: 'get', target: uuid })
}

/** The ConversationLog entity for a chat key (wa_chat_jid = data.chat). */
export async function findLogByChat(chatKey: string): Promise<ConversationLog | null> {
  const result = await mg<{ results?: ConversationLog[] }>({
    op: 'query',
    target_type: 'entity',
    type: 'ConversationLog',
    filters: { chat: chatKey },
    count: 5,
  })
  return result.results?.[0] ?? null
}

/** Full inspector for one fact: supersedes-resolved live item + File family
 *  (contained_by children) + parent links. Powers the Details hideaway — the
 *  raw material for the later trace-back-to-origins feature. */
export async function itemInspect(uuid: string): Promise<ItemInspector> {
  return api<ItemInspector>(`/api/v1/items/${encodeURIComponent(uuid)}`)
}

/** FTS search over message bodies (BM25; scope-enforced pre-match upstream).
 *  No server snippets — rows carry full data; the excerpt is client-side.
 *  The upstream fact search spans ALL fact types (Emails, Files, …); missy
 *  is the chat-log viewer, so non-Message hits are filtered out here. */
export async function searchMessages(query: string, limit = 50): Promise<SearchHit[]> {
  const result = await mg<{ results?: SearchHit[]; count?: number }>({
    op: 'search',
    query,
    target_type: 'fact',
    coverage: 'content',
    effort: 'standard',
    strategy: 'lexical',
    limit,
  })
  return (result.results ?? []).filter((hit) => hit.type === 'Message')
}

/** Map of chat join key → captured live-message count, over ALL Message
 *  facts. The corpus reality (2026-12-09): only ~55 of ~395 whatsapp chats
 *  have captured messages — the provider drains only chats opened in a
 *  capture session — so the list badges which chats actually have records
 *  instead of letting every row look broken. Pages the /mg query (100/page).
 *  Cached per tab in sessionStorage: the corpus moves slowly; chips appear
 *  when the fetch lands, never blocking the list paint. */
export async function fetchCapturedCounts(): Promise<Map<string, number>> {
  try {
    const cached = sessionStorage.getItem('missy-captured-counts')
    if (cached) {
      const obj = JSON.parse(cached) as Record<string, number>
      return new Map(Object.entries(obj))
    }
  } catch {
    /* private mode — fetch without caching */
  }
  const counts = new Map<string, number>()
  const pageSize = 100
  let total = Infinity
  for (let start = 0; start < total; start += pageSize) {
    const result = await mg<{ results?: MessageFact[]; total?: number }>({
      op: 'query',
      target_type: 'fact',
      type: 'Message',
      count: pageSize,
      start_index: start,
    })
    total = result.total ?? start
    for (const m of result.results ?? []) {
      const key = m.metadata?.wa_chat_jid ?? m.data?.channel
      if (key) counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    if ((result.results?.length ?? 0) < pageSize) break
  }
  try {
    sessionStorage.setItem('missy-captured-counts', JSON.stringify(Object.fromEntries(counts)))
  } catch {
    /* ignore */
  }
  return counts
}

/* ---------------- display helpers (pure, unit-tested) ---------------- */

/** Sender label for a message row. */
export function senderOf(m: MessageFact): string {
  return m.data.sender || m.metadata.wa_sender_jid || 'unknown'
}

/** True when the fact records a deletion (render muted "deleted" styling). */
export function isTombstone(m: MessageFact): boolean {
  return m.metadata.kind === 'tombstone'
}

/** Day label for grouping — sent_at only counts when it carries a date
 *  (WhatsApp as-shown values may be time-only); otherwise the capture date. */
export function dayLabelOf(m: MessageFact): string {
  const sent = m.data.sent_at
  if (sent && /\d{4}/.test(sent)) return sent.slice(0, 10)
  const cap = m.realized_at ?? m.canonical_at ?? ''
  return cap.slice(0, 10)
}

/** Time label shown on a row — as-shown time preferred. */
export function timeLabelOf(m: MessageFact): string {
  const sent = m.data.sent_at
  if (sent) return sent
  const cap = m.realized_at ?? ''
  return cap.length >= 16 ? cap.slice(11, 16) : cap
}

/** Excerpt around the first match (case-insensitive), for search rows. */
export function excerptAround(text: string, query: string, radius = 60): string {
  if (!text) return ''
  const flat = text.replace(/\s+/g, ' ').trim()
  if (!query) return flat.slice(0, radius * 2)
  const idx = flat.toLowerCase().indexOf(query.toLowerCase())
  if (idx < 0) return flat.slice(0, radius * 2)
  const start = Math.max(0, idx - radius)
  const end = Math.min(flat.length, idx + query.length + radius)
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`
}
