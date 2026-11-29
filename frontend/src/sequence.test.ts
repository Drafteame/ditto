import { describe, expect, it } from 'vitest'
import { describeSequence, nextCursor, worstSequenceStatus } from './sequence'
import type { Mock, MockSequence } from './types'

const steps = (...statuses: number[]) => statuses.map(status => ({ status, body: {} }))

describe('nextCursor', () => {
  it.each([
    // served is 1-based; the result is the 0-based step the backend reads next.
    ['loop', 3, 3, 0],
    ['loop', 1, 3, 1],
    ['stay', 3, 3, 2],
    ['stay', 1, 3, 1],
    ['reset', 3, 3, 3],
    ['proxy', 3, 3, 3],
  ] as const)('%s after serving %i of %i reads step %i', (onEnd, served, len, want) => {
    expect(nextCursor(served, len, onEnd)).toBe(want)
  })

  it('is 0 for an empty sequence', () => {
    expect(nextCursor(1, 0, 'loop')).toBe(0)
  })
})

describe('describeSequence', () => {
  const seq = (on_end: MockSequence['on_end'], current_step: number): MockSequence => ({ steps: steps(200, 201), on_end, current_step })

  it('shows the next step', () => {
    expect(describeSequence(seq('loop', 1))?.label).toBe('2/2')
  })

  it('flags the fallback body once a reset sequence is exhausted', () => {
    expect(describeSequence(seq('reset', 2))).toMatchObject({ label: '↺/2', fallbackNext: true, proxyNext: false })
  })

  it('flags the real backend once a proxy sequence is exhausted', () => {
    expect(describeSequence(seq('proxy', 2))).toMatchObject({ label: '→ real', fallbackNext: false, proxyNext: true })
  })

  it('is null without steps', () => {
    expect(describeSequence(undefined)).toBeNull()
    expect(describeSequence({ steps: [], on_end: 'loop' })).toBeNull()
  })
})

describe('worstSequenceStatus', () => {
  const mock = (status: number, on_end: MockSequence['on_end'], ...stepStatuses: number[]): Mock =>
    ({ method: 'GET', path: '/x', status, body: {}, enabled: true, source: 'x.json', sequence: { steps: steps(...stepStatuses), on_end } })

  it('takes the highest step status', () => {
    expect(worstSequenceStatus(mock(200, 'loop', 200, 503, 404))).toBe(503)
  })

  it('counts the fallback status only for reset, the one mode that serves it', () => {
    expect(worstSequenceStatus(mock(500, 'reset', 200))).toBe(500)
    expect(worstSequenceStatus(mock(500, 'stay', 200))).toBe(200)
  })

  it('is null without steps', () => {
    expect(worstSequenceStatus(mock(200, 'loop'))).toBeNull()
  })
})
