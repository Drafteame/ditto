import type { PlayerEvent } from './types'

const SSE_URL = '/__ditto__/api/sequences/events'

/**
 * Follows sequence player events over SSE and reconnects after errors.
 * onReconnect runs when the stream comes back, since events may have been
 * missed. Returns a function that closes the stream.
 */
export function connectSequenceEvents(onEvent: (event: PlayerEvent) => void, onReconnect: () => void): () => void {
  let es: EventSource | null = null
  let reconnectTimeout: ReturnType<typeof setTimeout> | null = null
  let hasConnectedBefore = false

  function connect() {
    es = new EventSource(SSE_URL)
    es.onopen = () => {
      if (hasConnectedBefore) onReconnect()
      hasConnectedBefore = true
    }
    es.onmessage = (e) => {
      try {
        onEvent(JSON.parse(e.data) as PlayerEvent)
      } catch (err) {
        console.warn('failed to parse sequence event', err)
      }
    }
    es.onerror = () => {
      es?.close()
      reconnectTimeout = setTimeout(connect, 3000)
    }
  }

  connect()
  return () => {
    es?.close()
    if (reconnectTimeout) clearTimeout(reconnectTimeout)
  }
}
