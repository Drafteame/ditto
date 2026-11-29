// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { expect, it } from 'vitest'
import { useSearch } from './useSearch'

it('starts each query at its first match and wraps around', () => {
  const { result } = renderHook(() => useSearch('ab ab ab'))
  act(() => result.current.setQuery('ab'))
  expect(result.current.matches).toEqual([0, 3, 6])
  act(() => result.current.go(1))
  act(() => result.current.go(1))
  expect(result.current.idx).toBe(2)
  act(() => result.current.go(1))
  expect(result.current.idx).toBe(0)
  act(() => result.current.go(-1))
  act(() => result.current.setQuery('a'))
  expect(result.current.idx).toBe(0)
})

it('keeps the position valid when edits remove matches', () => {
  const { result, rerender } = renderHook(({ text }) => useSearch(text), { initialProps: { text: 'x x x' } })
  act(() => result.current.setQuery('x'))
  act(() => result.current.go(-1))
  expect(result.current.idx).toBe(2)
  rerender({ text: 'x' })
  expect(result.current.idx).toBe(0)
  expect(result.current.noMatches).toBe(false)
})
