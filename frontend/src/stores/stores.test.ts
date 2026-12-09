// The stores' synchronous reducers, driven through zustand's getState and
// setState. Actions that call the API are covered once api.ts can be stubbed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LogEvent, Mock, PlayerEvent, PlayerState } from '../types'
import { useEventTemplateStore } from './useEventTemplateStore'
import { useLogStore } from './useLogStore'
import { useMockStore } from './useMockStore'
import { sequenceErrorMessage, useSequenceStore } from './useSequenceStore'
import { ApiError } from '../api'
import { openTimelines } from '../actions'
import { useAppUiStore } from './useAppUiStore'

const logEvent = (n: number, overrides: Partial<LogEvent> = {}): LogEvent => ({
  id: `log-${n}`, cursor: `s:${n}`, timestamp: '', type: 'PROXY', method: 'GET', path: '/x', status: 200, duration_ms: 1,
  ...overrides,
})

beforeEach(() => {
  useLogStore.setState(useLogStore.getInitialState(), true)
  useMockStore.setState(useMockStore.getInitialState(), true)
  useSequenceStore.setState(useSequenceStore.getInitialState(), true)
  useEventTemplateStore.setState(useEventTemplateStore.getInitialState(), true)
})

describe('useLogStore', () => {
  const log = () => useLogStore.getState()

  it('appends events and keeps the same state for duplicates', () => {
    log().appendLogEvents([logEvent(1), logEvent(2)])
    const before = log().logEntries
    log().appendLogEvents([logEvent(2)])
    expect(log().logEntries).toBe(before)
    expect(before.map(e => e.id)).toEqual(['log-1', 'log-2'])
  })

  it('fills in the selected entry when its event arrives after the selection', () => {
    log().selectLog('log-2')
    expect(log().selectedEntry).toBeNull()
    log().appendLogEvents([logEvent(1), logEvent(2, { path: '/arrived' })])
    expect(log().selectedEntry?.path).toBe('/arrived')
  })

  it('does not replace an entry that is already selected', () => {
    log().appendLogEvents([logEvent(1)])
    log().selectLog('log-1')
    const selected = log().selectedEntry
    log().appendLogEvents([logEvent(1, { path: '/again' }), logEvent(3)])
    expect(log().selectedEntry).toBe(selected)
  })

  it('clears entries and the selection', () => {
    log().appendLogEvents([logEvent(1)])
    log().selectLog('log-1')
    log().clearLog()
    expect(log()).toMatchObject({ logEntries: [], selectedLogId: null, selectedEntry: null })
  })
})

describe('useMockStore.advanceSequenceCursor', () => {
  const mock: Mock = {
    method: 'GET', path: '/x', status: 200, body: {}, enabled: true, source: 'x.json',
    response_mode: 'sequence',
    sequence: { steps: [{ status: 200, body: {} }, { status: 201, body: {} }], on_end: 'loop', current_step: 0 },
  }
  const served = (step: number, overrides: Partial<LogEvent> = {}) =>
    logEvent(step, { type: 'MOCK', mock_id: 'x.json', sequence_step: step, sequence_len: 2, ...overrides })

  it('moves the matching mock to the step the backend serves next', () => {
    useMockStore.setState({ mocks: [mock] })
    useMockStore.getState().advanceSequenceCursor(served(1))
    expect(useMockStore.getState().mocks[0].sequence?.current_step).toBe(1)
    useMockStore.getState().advanceSequenceCursor(served(2))
    expect(useMockStore.getState().mocks[0].sequence?.current_step).toBe(0)
  })

  it('ignores events for other mocks and non-sequence events', () => {
    useMockStore.setState({ mocks: [mock] })
    const before = useMockStore.getState().mocks
    useMockStore.getState().advanceSequenceCursor(served(1, { mock_id: 'other.json' }))
    useMockStore.getState().advanceSequenceCursor(logEvent(1, { type: 'PROXY' }))
    expect(useMockStore.getState().mocks).toBe(before)
  })
})

describe('useSequenceStore.applyPlayerEvent', () => {
  const state = (status: PlayerState['status']): PlayerState =>
    ({ sequence_id: 'seq', status, current_step: 1, total_steps: 3, speed: 1, updated_at: '' })
  const playerEvent = (type: PlayerEvent['type'], status: PlayerState['status']): PlayerEvent =>
    ({ type, sequence_id: 'seq', state: state(status), at: '' })

  it('records the player state and remembers a pending wait until the next step', () => {
    const seq = () => useSequenceStore.getState()
    seq().applyPlayerEvent(playerEvent('waiting', 'playing'))
    expect(seq().playerStates.seq.status).toBe('playing')
    expect(seq().waitingEvents.seq?.type).toBe('waiting')

    seq().applyPlayerEvent(playerEvent('step', 'playing'))
    expect(seq().waitingEvents.seq).toBeUndefined()
  })

  it('keeps a pending wait across plain state updates', () => {
    const seq = () => useSequenceStore.getState()
    seq().applyPlayerEvent(playerEvent('waiting', 'playing'))
    seq().applyPlayerEvent(playerEvent('state', 'paused'))
    expect(seq().playerStates.seq.status).toBe('paused')
    expect(seq().waitingEvents.seq?.type).toBe('waiting')
  })
})

describe('sequenceErrorMessage', () => {
  it('turns a 409 into "stop the player first", whatever the server text', () => {
    expect(sequenceErrorMessage(new ApiError(409, 'anything'))).toBe('Stop the player first.')
  })

  it('keeps any other message', () => {
    expect(sequenceErrorMessage(new ApiError(404, 'sequence not found'))).toBe('sequence not found')
    expect(sequenceErrorMessage(new Error('Failed to fetch'))).toBe('Failed to fetch')
  })
})

describe('store mutations', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('reload the list after a successful save', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('{"id":"t1","name":"Ping"}'))
      .mockResolvedValueOnce(new Response('{"templates":[{"id":"t1","name":"Ping"}]}'))
    vi.stubGlobal('fetch', fetchMock)
    await useEventTemplateStore.getState().saveTemplate({ name: 'Ping' })
    expect(fetchMock.mock.calls.map(c => c[0])).toEqual(['/__ditto__/api/event-templates', '/__ditto__/api/event-templates'])
    expect(useEventTemplateStore.getState().templates.map(t => t.id)).toEqual(['t1'])
  })

  it('reject on failure without setting the store error, which is for loads', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('name is required', { status: 400 })))
    await expect(useEventTemplateStore.getState().saveTemplate({})).rejects.toThrow('name is required')
    expect(useEventTemplateStore.getState().error).toBe('')
  })
})

describe('openTimelines', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('shows the timelines with the given one open, as Make timeline expects', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(
      url.endsWith('/state') ? '{"states":[]}' : '{"sequences":[{"id":"s1","name":"Odds"}]}',
    )))
    await openTimelines('s1')
    expect(useSequenceStore.getState().openId).toBe('s1')
    expect(useAppUiStore.getState().activeView).toBe('sequences')
  })
})
