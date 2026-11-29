import { describe, expect, it } from 'vitest'
import { keepCursorSession, mergeLogEvents, recoveryCursor } from './logStream'
import type { LogEvent, LogHistory } from './types'

const event = (seq: number, overrides: Partial<LogEvent> = {}): LogEvent => ({
  id: `log-session-${seq}`,
  cursor: `session:${seq}`,
  type: 'SOCKET',
  method: 'FRAME',
  path: '/channel',
  timestamp: new Date(seq).toISOString(),
  status: 200,
  duration_ms: 0,
  ...overrides,
})

const history = (h: Pick<LogHistory, 'events' | 'latest_cursor' | 'has_more'>): LogHistory =>
  ({ total: h.events.length, complete: !h.has_more, ...h })

const ids = (events: LogEvent[]) => events.map(e => e.id)

describe('mergeLogEvents', () => {
  const first = [event(1), event(2), event(3)]
  const recovered = mergeLogEvents(first, [event(2), event(3), event(4), event(5), event(5), event(0, { type: 'GAP' })], 4)

  it('dedupes, drops GAP markers and keeps the newest up to the limit', () => {
    expect(ids(recovered)).toEqual(['log-session-2', 'log-session-3', 'log-session-4', 'log-session-5'])
  })

  it('is a no-op for events it already has', () => {
    expect(mergeLogEvents(recovered, [event(4), event(5)], 4)).toEqual(recovered)
  })

  it('caps a large batch at the limit', () => {
    const batch = Array.from({ length: 5001 }, (_, i) => event(i + 6))
    expect(mergeLogEvents(recovered, batch, 5000)).toHaveLength(5000)
  })

  it('keeps the limit per kind, so socket traffic does not push out requests', () => {
    const request = event(100, { type: 'MOCK', id: 'request' })
    const sockets = Array.from({ length: 10 }, (_, i) => event(101 + i))
    const merged = mergeLogEvents([request], sockets, 4)
    expect(ids(merged)).toEqual(['request', ...ids(sockets.slice(-4))])
  })
})

describe('recoveryCursor', () => {
  it('resumes after the last recovered event while more history remains', () => {
    expect(recoveryCursor('session:2', history({ events: [event(3)], latest_cursor: 'session:8', has_more: true }))).toBe('session:3')
  })

  it('jumps to the latest cursor when the session changed', () => {
    expect(recoveryCursor('old:9', history({ events: [event(1)], latest_cursor: 'session:5', has_more: false }))).toBe('session:5')
  })

  it('stays empty with no history', () => {
    expect(recoveryCursor('', history({ events: [], latest_cursor: '', has_more: false }))).toBe('')
  })
})

describe('keepCursorSession', () => {
  it('keeps only events from the cursor session', () => {
    expect(ids(keepCursorSession([event(8), event(1, { id: 'new:2', cursor: 'new:2' })], 'new:1'))).toEqual(['new:2'])
  })

  it('keeps nothing without a cursor', () => {
    expect(keepCursorSession([event(8)], undefined)).toEqual([])
  })
})
