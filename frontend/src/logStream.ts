import type { LogEvent, LogHistory, LogHistoryGap } from './types'

export function laterCursor(a: string, b: string): string {
  const [aSession, aSeq] = a.split(':')
  const [bSession, bSeq] = b.split(':')
  if (aSession !== bSession) return b
  return Number(aSeq) >= Number(bSeq) ? a : b
}

export function mergeLogEvents(current: LogEvent[], incoming: LogEvent[], limit: number): LogEvent[] {
  const ids = new Set(current.map(event => event.id))
  const additions = incoming.filter(event => {
    if (event.type === 'GAP' || ids.has(event.id)) return false
    ids.add(event.id)
    return true
  })
  if (!additions.length) return current
  const merged = [...current, ...additions].sort((a, b) => sequence(a.cursor) - sequence(b.cursor))
  // Like the server, keep `limit` rows of each kind, so a busy socket
  // can't push HTTP requests out of the list.
  const kept = { http: 0, socket: 0 }
  const newestFirst: LogEvent[] = []
  for (let i = merged.length - 1; i >= 0; i--) {
    const kind = isHttpEvent(merged[i]) ? 'http' : 'socket'
    if (kept[kind] < limit) {
      kept[kind]++
      newestFirst.push(merged[i])
    }
  }
  return newestFirst.reverse()
}

/** The two kinds the log keeps apart: HTTP requests and socket events. */
export type LogKind = 'http' | 'socket'

/** MOCK, PROXY and MISS: the requests the HTTP area lists. */
export function isHttpEvent(event: LogEvent): boolean {
  return event.type === 'MOCK' || event.type === 'PROXY' || event.type === 'MISS'
}

export function recoveryCursor(previous: string, history: LogHistory): string {
  const recoveredThrough = history.has_more
    ? history.events[history.events.length - 1]?.cursor
    : history.latest_cursor
  return recoveredThrough ? (previous ? laterCursor(previous, recoveredThrough) : recoveredThrough) : previous
}

export function keepCursorSession(events: LogEvent[], cursor?: string): LogEvent[] {
  const session = cursor?.slice(0, cursor.lastIndexOf(':'))
  return session ? events.filter(event => event.cursor?.slice(0, event.cursor.lastIndexOf(':')) === session) : []
}

function sequence(cursor?: string): number {
  const value = Number(cursor?.slice(cursor.lastIndexOf(':') + 1))
  return Number.isFinite(value) ? value : 0
}

const SSE_URL = '/__ditto__/events'
const MAX_PENDING = 5000

export interface LogStreamHandlers {
  /** A batch of new events, flushed at most every 50 ms. */
  onEvents: (events: LogEvent[]) => void
  onConnect: () => void
  onDisconnect: () => void
  /** The stream came back after a disconnect; state may be stale. */
  onReconnect: () => void
  /** Fetches the events missed since `since` when the server reports a gap. */
  recover: (since: string, marker: LogEvent) => Promise<LogHistory>
  onGap: (gap: LogHistoryGap | null, marker: LogEvent) => void
}

/**
 * Follows the server's event log over SSE: batches events, reconnects from
 * the last applied cursor, and recovers missed events when the server
 * reports a gap. Returns a function that closes the stream.
 */
export function connectLogStream(handlers: LogStreamHandlers): () => void {
let es: EventSource | null = null
let reconnectTimeout: ReturnType<typeof setTimeout> | null = null
let flushTimeout: ReturnType<typeof setTimeout> | null = null
let hasConnectedBefore = false
let alive = true
let recoveryInFlight = false
let queuedGap: LogEvent | null = null
let lastAppliedCursor = ''
let pending: LogEvent[] = []

function flushPending() {
  if (flushTimeout) clearTimeout(flushTimeout)
  flushTimeout = null
  if (recoveryInFlight) return
  if (!pending.length) return
  const batch = pending
  pending = []
  handlers.onEvents(batch)
  for (const event of batch) {
    if (event.cursor) lastAppliedCursor = lastAppliedCursor ? laterCursor(lastAppliedCursor, event.cursor) : event.cursor
  }
}

function scheduleFlush() {
  if (flushTimeout) return
  flushTimeout = setTimeout(flushPending, 50)
}

async function handleGap(marker: LogEvent, chained = false) {
  if (recoveryInFlight && !chained) {
    queuedGap = marker
    return
  }
  if (!chained) {
    flushPending()
    recoveryInFlight = true
  }
  const requestedFrom = lastAppliedCursor
  let recovered = false
  try {
    const history = await handlers.recover(requestedFrom, marker)
    if (!alive) return
    const gap = history.gap ?? (marker.gap_reason ? { reason: marker.gap_reason, from_cursor: marker.gap_from_cursor, to_cursor: marker.gap_to_cursor } : undefined)
    if (gap?.reason === 'server_reset') {
      lastAppliedCursor = ''
      pending = keepCursorSession(pending, history.latest_cursor)
      handlers.onGap(gap, marker)
    }
    if (history.events.length) handlers.onEvents(history.events)
    lastAppliedCursor = recoveryCursor(lastAppliedCursor, history)
    if (gap?.reason !== 'server_reset') handlers.onGap(gap ?? null, marker)
    recovered = true
  } catch {
    if (!alive) return
    handlers.onGap({ reason: 'recovery_failed', from_cursor: requestedFrom }, marker)
    pending = []
    if (flushTimeout) clearTimeout(flushTimeout)
    flushTimeout = null
    es?.close()
    if (reconnectTimeout) clearTimeout(reconnectTimeout)
    reconnectTimeout = setTimeout(connect, 1000)
  } finally {
    if (alive && queuedGap) {
      const next = queuedGap
      queuedGap = null
      void handleGap(next, true)
    } else {
      recoveryInFlight = false
      if (alive && recovered) flushPending()
    }
  }
}

function connect() {
  const url = lastAppliedCursor ? `${SSE_URL}?since=${encodeURIComponent(lastAppliedCursor)}` : SSE_URL
  es = new EventSource(url)
  es.onopen = () => {
    handlers.onConnect()
    if (hasConnectedBefore) handlers.onReconnect()
    hasConnectedBefore = true
  }
  es.onmessage = (e) => {
    const event: LogEvent = JSON.parse(e.data)
    if (event.stream_gap || event.type === 'GAP') {
      void handleGap(event)
      return
    }
    if (pending.length >= MAX_PENDING) {
      if (recoveryInFlight) {
        pending = []
        queuedGap = { type: 'GAP', method: 'GAP', id: 'pending-overflow', timestamp: new Date().toISOString(), path: '', status: 0, duration_ms: 0, stream_gap: true, gap_reason: 'pending_overflow' }
      } else flushPending()
    }
    pending.push(event)
    scheduleFlush()
  }
  es.onerror = () => {
    if (!recoveryInFlight) flushPending()
    handlers.onDisconnect()
    es?.close()
    reconnectTimeout = setTimeout(connect, 3000)
  }
}

const onVisibility = () => { if (document.visibilityState === 'hidden') flushPending() }
document.addEventListener('visibilitychange', onVisibility)

  connect()
  return () => {
    alive = false
    es?.close()
    if (reconnectTimeout) clearTimeout(reconnectTimeout)
    if (flushTimeout) clearTimeout(flushTimeout)
    document.removeEventListener('visibilitychange', onVisibility)
  }
}
