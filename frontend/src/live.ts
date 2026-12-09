// Keeps the stores in sync with the server: the initial load, the log
// stream, the sequence player stream, and the refreshes some events imply.
import * as api from './api'
import { connectLogStream } from './logStream'
import { connectSequenceEvents } from './sequenceEvents'
import { useChannelModeStore } from './stores/useChannelModeStore'
import { useEventTemplateStore } from './stores/useEventTemplateStore'
import { useLogStore } from './stores/useLogStore'
import { useMockStore } from './stores/useMockStore'
import { useRecordingStore } from './stores/useRecordingStore'
import { useSchemaStore } from './stores/useSchemaStore'
import { useSequenceStore } from './stores/useSequenceStore'
import { useSocketStore } from './stores/useSocketStore'

const GAP_NOTICES: Record<string, string> = {
  server_reset: 'Ditto restarted, so the log was reloaded.',
  cursor_ahead: 'Ditto restarted, so the log was reloaded.',
  slow_client: 'This window fell behind, so the log was reloaded.',
  evicted: 'The log was reloaded. The oldest events were dropped to save memory.',
  retention_window: 'The log was reloaded. The oldest events were dropped to save memory.',
  event_not_retained: 'The log was reloaded. Some events were not kept and cannot be shown.',
}

/** The plain notice shown when the live log reloads after losing its place. */
export function gapNotice(reason: string): string {
  return GAP_NOTICES[reason] ?? 'The live log lost its place, so it was reloaded. Some events may be missing.'
}

/** Loads everything the dashboard shows. */
export function loadAll() {
  void useMockStore.getState().loadMocks()
  void useSocketStore.getState().loadClients()
  void useSocketStore.getState().loadAdapterProfiles()
  void useChannelModeStore.getState().loadModes()
  void useChannelModeStore.getState().loadLiveTarget()
  void useRecordingStore.getState().loadRecordings()
  void useSchemaStore.getState().loadSchemas()
  void useEventTemplateStore.getState().loadTemplates()
  void useSequenceStore.getState().loadSequences()
}

/**
 * Wraps fn so that calls within `ms` of the first one collapse into a
 * single call at the end of the window.
 */
export function coalesce(fn: () => void, ms: number) {
  let timer: ReturnType<typeof setTimeout> | null = null
  const run = () => {
    if (timer) return
    timer = setTimeout(() => {
      timer = null
      fn()
    }, ms)
  }
  run.cancel = () => {
    if (timer) clearTimeout(timer)
    timer = null
  }
  return run
}

const SOCKET_CLIENT_METHODS = ['CONNECT', 'CLOSE', 'SUBSCRIBE', 'UNSUBSCRIBE', 'LIVE_CONNECT', 'LIVE_CLOSE']

/** Connects both event streams to the stores. Returns a function that stops them. */
export function startLiveUpdates(): () => void {
  const log = useLogStore.getState()
  const refreshClients = coalesce(() => void useSocketStore.getState().loadClients(), 250)
  const refreshModes = coalesce(() => void useChannelModeStore.getState().loadModes(), 250)
  const refreshRecordings = coalesce(() => void useRecordingStore.getState().loadRecordings(), 250)

  const stopLog = connectLogStream({
    onEvents: events => {
      log.appendLogEvents(events)
      for (const event of events) {
        useMockStore.getState().advanceSequenceCursor(event)
        if (event.type === 'SOCKET' && SOCKET_CLIENT_METHODS.includes(event.method)) refreshClients()
        if (event.type === 'MODE') refreshModes()
        if (event.type === 'RECORD') refreshRecordings()
      }
    },
    onConnect: () => log.setConnected(true),
    onDisconnect: () => log.setConnected(false),
    onReconnect: loadAll,
    recover: since => api.fetchLogHistory({ since, limit: 10000 }),
    onGap: (gap, marker) => {
      const reason = gap?.reason ?? marker.gap_reason ?? 'stream_gap'
      if (reason === 'server_reset') log.clearLog()
      log.setGapNotice(gapNotice(reason))
    },
  })
  const stopSequences = connectSequenceEvents(
    event => useSequenceStore.getState().applyPlayerEvent(event),
    () => void useSequenceStore.getState().loadPlayerStates(),
  )

  return () => {
    stopLog()
    stopSequences()
    refreshClients.cancel()
    refreshModes.cancel()
    refreshRecordings.cancel()
  }
}
