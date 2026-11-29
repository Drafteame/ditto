import { useCallback, useEffect, useRef, useState, type UIEvent } from 'react'
import { virtualRange } from '../virtual'

interface VirtualListOptions {
  count: number
  rowHeight: number
  /** Height of a header row inside the scroll container, if any. */
  headerHeight?: number
}

/**
 * Windowing for a scrollable list of fixed-height rows. Attach `ref` and
 * `onScroll` to the scroll container and render rows `range.start` to
 * `range.end` between spacers of `range.top` and `range.bottom` pixels.
 *
 * `ref` is a callback ref, so the container is measured whenever it
 * mounts, including a list that only appears once it has rows.
 * `viewportHeight` is 0 while the container is hidden (display: none).
 */
export function useVirtualList({ count, rowHeight, headerHeight = 0 }: VirtualListOptions) {
  const elementRef = useRef<HTMLDivElement | null>(null)
  const [element, setElement] = useState<HTMLDivElement | null>(null)
  const [scroll, setScroll] = useState({ top: 0, height: 600 })

  const ref = useCallback((el: HTMLDivElement | null) => {
    elementRef.current = el
    setElement(el)
  }, [])

  useEffect(() => {
    if (!element) return
    const measure = () => setScroll({ top: element.scrollTop, height: element.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])

  const onScroll = useCallback((e: UIEvent<HTMLDivElement>) => {
    setScroll({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })
  }, [])

  const scrollToTop = useCallback(() => {
    if (elementRef.current) elementRef.current.scrollTop = 0
    setScroll(current => ({ ...current, top: 0 }))
  }, [])

  const scrollToBottom = useCallback(() => {
    const el = elementRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [])

  const range = virtualRange(Math.max(0, scroll.top - headerHeight), Math.max(rowHeight, scroll.height - headerHeight), rowHeight, count)
  return { ref, range, viewportHeight: scroll.height, onScroll, scrollToTop, scrollToBottom }
}
