import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mergeLogEvents } from '../logStream'
import type { LogEvent, LogHistory, LogHistoryGap } from '../types'
import { useSSE } from './useSSE'

// useSSE only needs useRef and useEffect; run the effect immediately and keep
// its cleanup so each test can tear the stream down.
let cleanup: (() => void) | void
vi.mock('react', () => ({
  useRef: <T>(current: T) => ({ current }),
  useEffect: (effect: () => (() => void) | void) => { cleanup = effect() },
}))

class FakeEventSource {
  static instances: FakeEventSource[] = []
  onopen?: () => void
  onmessage?: (e: { data: string; lastEventId: string }) => void
  onerror?: () => void
  closed = false
  constructor(public url: string) {
    FakeEventSource.instances.push(this)
    queueMicrotask(() => this.onopen?.())
  }
  send(value: LogEvent) { this.onmessage?.({ data: JSON.stringify(value), lastEventId: value.cursor || '' }) }
  close() { this.closed = true }
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const waitFor = async (predicate: () => boolean) => {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return
    await wait(5)
  }
  throw new Error('timed out waiting for SSE recovery state')
}
const event = (cursor: string, overrides: Partial<LogEvent> = {}): LogEvent => ({
  id: `log-${cursor}`,
  cursor,
  timestamp: new Date().toISOString(),
  type: 'SOCKET', method: 'FRAME', path: '/channel', status: 200, duration_ms: 0,
  ...overrides,
})
const gap = (id: string, reason?: string) => event('', { id, type: 'GAP', method: 'GAP', stream_gap: true, gap_reason: reason })
const history = (events: LogEvent[], latest: string, extra: Partial<LogHistory> = {}): LogHistory =>
  ({ events, latest_cursor: latest, has_more: false, total: events.length, complete: true, ...extra })

type Recovery = { since: string; resolve: (h: LogHistory) => void }

function connect(onEvents: (batch: LogEvent[]) => void, onGap: (gap: LogHistoryGap | null, marker: LogEvent) => void = () => {}) {
  const recoveries: Recovery[] = []
  const noop = () => {}
  // eslint-disable-next-line react-hooks/rules-of-hooks -- React is mocked above; this drives the effect directly.
  useSSE(onEvents, noop, noop, noop, since => new Promise(resolve => recoveries.push({ since, resolve })), onGap)
  return { stream: FakeEventSource.instances[FakeEventSource.instances.length - 1], recoveries }
}

beforeEach(() => {
  vi.stubGlobal('EventSource', FakeEventSource)
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} })
})

afterEach(() => {
  cleanup?.()
  vi.unstubAllGlobals()
})

it('recovers from the last applied cursor and queues a second gap behind the first', async () => {
  let rows: LogEvent[] = []
  const { stream, recoveries } = connect(batch => { rows = mergeLogEvents(rows, batch, 5000) })

  stream.send(event('session:1'))
  await wait(65)
  stream.send(gap('gap-1', 'slow_client'))
  await waitFor(() => recoveries.length === 1)
  expect(recoveries[0].since).toBe('session:1')

  stream.send(event('session:5'))
  stream.send(gap('gap-2', 'slow_client'))
  await wait(65)
  expect(rows.map(r => r.cursor)).toEqual(['session:1'])

  recoveries[0].resolve(history([event('session:2')], 'session:2'))
  await waitFor(() => recoveries.length === 2)
  expect(recoveries[1].since, 'a queued GAP must not advance the cursor to later pending events').toBe('session:2')

  recoveries[1].resolve(history([event('session:3'), event('session:4'), event('session:5')], 'session:5'))
  await wait(70)
  expect(rows.map(r => r.cursor)).toEqual(['session:1', 'session:2', 'session:3', 'session:4', 'session:5'])
})

it('discards pending events from the old session on a server reset', async () => {
  let rows: LogEvent[] = []
  const { stream, recoveries } = connect(
    batch => { rows = mergeLogEvents(rows, batch, 5000) },
    g => { if (g?.reason === 'server_reset') rows = [] },
  )

  stream.send(event('old:1'))
  await wait(65)
  stream.send(gap('reset-gap', 'server_reset'))
  await waitFor(() => recoveries.length === 1)
  stream.send(event('old:2'))
  stream.send(event('new:1'))
  await wait(65)

  recoveries[0].resolve(history([event('new:1')], 'new:1', { gap: { reason: 'server_reset' } }))
  await wait(70)
  expect(rows.map(r => r.cursor)).toEqual(['new:1'])
})

it('ignores a recovery that resolves after cleanup', async () => {
  let received = 0
  const { stream, recoveries } = connect(batch => { received += batch.length })

  stream.send(gap('late-gap'))
  await waitFor(() => recoveries.length === 1)
  cleanup?.()
  cleanup = undefined
  recoveries[0].resolve(history([event('late:1')], 'late:1'))
  await wait(10)
  expect(received).toBe(0)
})
