import { expect, it } from 'vitest'
import { virtualRange } from './virtual'

it('renders nothing for an empty list, wherever the scroll is', () => {
  expect(virtualRange(1_000_000, 300, 36, 0)).toEqual({ start: 0, end: 0, top: 0, bottom: 0 })
})

it('renders an empty window when scrolled past the end', () => {
  expect(virtualRange(1_000_000, 300, 36, 10)).toEqual({ start: 10, end: 10, top: 360, bottom: 0 })
})

it('renders the visible rows plus overscan', () => {
  expect(virtualRange(72, 108, 36, 100)).toEqual({ start: 0, end: 13, top: 0, bottom: 3132 })
  expect(virtualRange(72, 180, 36, 100)).toEqual({ start: 0, end: 15, top: 0, bottom: 3060 })
})
