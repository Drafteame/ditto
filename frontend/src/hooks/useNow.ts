import { useEffect, useState } from 'react'

/**
 * The current time in milliseconds, refreshed every `intervalMs` while
 * `intervalMs` is set. Pass null to stop ticking (the value then stays at
 * the last tick).
 */
export function useNow(intervalMs: number | null): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (intervalMs === null) return
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}
