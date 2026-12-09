import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { coalesce, gapNotice } from './live'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it('collapses calls within the window into one call at its end', () => {
  const fn = vi.fn()
  const run = coalesce(fn, 250)
  run(); run(); run()
  expect(fn).not.toHaveBeenCalled()
  vi.advanceTimersByTime(250)
  expect(fn).toHaveBeenCalledTimes(1)
  run()
  vi.advanceTimersByTime(250)
  expect(fn).toHaveBeenCalledTimes(2)
})

it('cancel drops a pending call', () => {
  const fn = vi.fn()
  const run = coalesce(fn, 250)
  run()
  run.cancel()
  vi.advanceTimersByTime(500)
  expect(fn).not.toHaveBeenCalled()
})

it('explains each gap reason in plain words, with a fallback for unknown ones', () => {
  expect(gapNotice('server_reset')).toBe('Ditto restarted, so the log was reloaded.')
  expect(gapNotice('slow_client')).toBe('This window fell behind, so the log was reloaded.')
  expect(gapNotice('evicted')).toContain('oldest events were dropped')
  expect(gapNotice('event_not_retained')).toContain('not kept')
  expect(gapNotice('something_new')).toBe('The live log lost its place, so it was reloaded. Some events may be missing.')
})
