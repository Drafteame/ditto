import { useCallback, useMemo, useRef, useState } from 'react'

/**
 * Manages text-search state for a block of text.
 * Navigation side-effects (scrolling, selection) are handled by the consumer
 * via useEffect on idx/matches, keeping the hook free of DOM concerns.
 */
export function useSearch(text: string) {
  const [query, setQueryState] = useState('')
  const [rawIdx, setIdx] = useState(0)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    const lower = text.toLowerCase()
    const result: number[] = []
    let i = 0
    while ((i = lower.indexOf(q, i)) !== -1) {
      result.push(i)
      i += q.length
    }
    return result
  }, [query, text])

  // A new query starts at its first match. Editing the text does not reset
  // the position or trigger navigation.
  const setQuery = useCallback((next: string) => {
    setQueryState(next)
    setIdx(0)
  }, [])

  // Kept valid when matches shrink (e.g. the text was edited).
  const idx = Math.min(rawIdx, Math.max(0, matches.length - 1))

  const go = useCallback(
    (dir: 1 | -1) => {
      if (matches.length === 0) return
      setIdx((idx + dir + matches.length) % matches.length)
    },
    [idx, matches.length],
  )

  const handleClear = useCallback(() => {
    setQuery('')
    searchInputRef.current?.blur()
  }, [setQuery])

  return {
    query,
    setQuery,
    idx,
    matches,
    go,
    handleClear,
    searchInputRef,
    noMatches: query.trim() !== '' && matches.length === 0,
  }
}
