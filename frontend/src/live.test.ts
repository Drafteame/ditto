import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { coalesce } from './live'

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
