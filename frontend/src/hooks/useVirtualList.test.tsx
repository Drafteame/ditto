// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useVirtualList } from './useVirtualList'

// jsdom has no layout: give every element a 360px viewport, and record
// what ResizeObserver is asked to watch.
const observed: Element[] = []
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe(el: Element) { observed.push(el) }
    disconnect() {}
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 360 })
})
afterEach(() => {
  cleanup()
  observed.length = 0
  vi.unstubAllGlobals()
})

function List({ count }: { count: number }) {
  const [shown, setShown] = useState(false)
  const { ref, onScroll, range } = useVirtualList({ count, rowHeight: 36 })
  return (
    <>
      <button onClick={() => setShown(true)}>show</button>
      <output>{`${range.start}-${range.end}`}</output>
      {shown && <div ref={ref} onScroll={onScroll} />}
    </>
  )
}

it('measures a list that only appears after the first render', () => {
  render(<List count={1000} />)
  fireEvent.click(screen.getByText('show'))
  expect(observed).toHaveLength(1)
  // 360px / 36px = 10 visible rows, plus 8 rows of overscan.
  expect(screen.getByRole('status').textContent).toBe('0-18')
})
