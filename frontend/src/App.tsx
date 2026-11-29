import { useCallback, useEffect, useRef } from 'react'
import { closeTopLayer } from './actions'
import { useSSE } from './hooks/useSSE'
import { useSequenceEvents } from './hooks/useSequenceEvents'
import { useAppShortcuts } from './hooks/useAppShortcuts'
import * as api from './api'
import { useEventTemplateStore } from './stores/useEventTemplateStore'
import { useSequenceStore } from './stores/useSequenceStore'
import { useLogStore } from './stores/useLogStore'
import { useMockStore } from './stores/useMockStore'
import { useAppUiStore } from './stores/useAppUiStore'
import { useSchemaStore } from './stores/useSchemaStore'
import { useSocketStore } from './stores/useSocketStore'
import { useChannelModeStore } from './stores/useChannelModeStore'
import { useRecordingStore } from './stores/useRecordingStore'
import { AppShell } from './components/AppShell'
import { LogPanel } from './components/LogPanel'
import { SocketsView } from './views/SocketsView'
import { EventTemplatesPanel } from './components/EventTemplatesPanel'
import { SequencesPanel } from './components/SequencesPanel'
import { RecordingsView } from './views/RecordingsView'

const views = { requests: LogPanel, sockets: SocketsView, templates: EventTemplatesPanel, sequences: SequencesPanel, recordings: RecordingsView }
const viewNames = Object.keys(views) as (keyof typeof views)[]

// Store actions are stable, so they can be read once.
const { appendLogEvents, setConnected, clearLog, setGapNotice } = useLogStore.getState()
const { loadMocks, advanceSequenceCursor } = useMockStore.getState()
const { setUpdateInfo, toggleSidebarOpen, toggleSidebarCollapsed } = useAppUiStore.getState()

export default function App() {
  const activeView = useAppUiStore(state => state.activeView)
  const socketRefreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const modeRefreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const recordingRefreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const refreshData = useCallback(() => {
    loadMocks()
    useSocketStore.getState().loadClients()
    useSocketStore.getState().loadAdapterProfiles()
    useChannelModeStore.getState().loadModes()
    useChannelModeStore.getState().loadLiveTarget()
    useRecordingStore.getState().loadRecordings()
    useSchemaStore.getState().loadSchemas()
    useEventTemplateStore.getState().loadTemplates()
    useSequenceStore.getState().loadSequences()
  }, [])

  const scheduleSocketClientRefresh = useCallback(() => {
    if (socketRefreshTimer.current) return
    socketRefreshTimer.current = setTimeout(() => {
      useSocketStore.getState().loadClients()
      socketRefreshTimer.current = null
    }, 250)
  }, [])

  const scheduleModeRefresh = useCallback(() => {
    if (modeRefreshTimer.current) return
    modeRefreshTimer.current = setTimeout(() => {
      useChannelModeStore.getState().loadModes()
      modeRefreshTimer.current = null
    }, 250)
  }, [])

  const scheduleRecordingRefresh = useCallback(() => {
    if (recordingRefreshTimer.current) return
    recordingRefreshTimer.current = setTimeout(() => {
      useRecordingStore.getState().loadRecordings()
      recordingRefreshTimer.current = null
    }, 250)
  }, [])

  useSSE(
    useCallback((events) => {
      appendLogEvents(events)
      events.forEach(event => {
        advanceSequenceCursor(event)
        if (event.type === 'SOCKET' && ['CONNECT', 'CLOSE', 'SUBSCRIBE', 'UNSUBSCRIBE', 'LIVE_CONNECT', 'LIVE_CLOSE'].includes(event.method)) {
          scheduleSocketClientRefresh()
        }
        if (event.type === 'MODE') scheduleModeRefresh()
        if (event.type === 'RECORD') scheduleRecordingRefresh()
      })
    }, [scheduleModeRefresh, scheduleRecordingRefresh, scheduleSocketClientRefresh]),
    useCallback(() => setConnected(true), []),
    useCallback(() => setConnected(false), []),
    useCallback(() => refreshData(), [refreshData]),
    useCallback(async (since: string) => {
      return api.fetchLogHistory({ since, limit: 5000 })
    }, []),
    useCallback((gap, marker) => {
      const reason = gap?.reason ?? marker.gap_reason ?? 'stream_gap'
      const suffix = ` (${reason.replace(/_/g, ' ')})`
      if (reason === 'server_reset') clearLog()
      setGapNotice(`Event history had a gap${suffix}. Retained events were reloaded; older evicted events may be missing.`)
    }, []),
  )

  useSequenceEvents(
    useCallback((event) => {
      useSequenceStore.getState().applyPlayerEvent(event)
    }, []),
    useCallback(() => {
      useSequenceStore.getState().loadPlayerStates()
    }, []),
  )

  useEffect(() => {
    refreshData()
    api.fetchUpdateCheck().then(data => {
      if (data.available) setUpdateInfo(data)
    }).catch(() => {})
  }, [refreshData])

  useEffect(() => {
    return () => {
      if (socketRefreshTimer.current) {
        clearTimeout(socketRefreshTimer.current)
      }
      if (modeRefreshTimer.current) {
        clearTimeout(modeRefreshTimer.current)
      }
      if (recordingRefreshTimer.current) {
        clearTimeout(recordingRefreshTimer.current)
      }
    }
  }, [])

  useAppShortcuts({
    onEscape: closeTopLayer,
    onToggleSidebar: toggleSidebarOpen,
    onToggleSidebarCollapsed: toggleSidebarCollapsed,
    onClearLog: clearLog,
  })

  return (
    <AppShell>
      {/* Every view stays mounted and only the active one is shown, so
          switching tabs keeps drafts, filters and selections. */}
      {viewNames.map(name => {
        const View = views[name]
        return (
          <div key={name} style={{ display: name === activeView ? 'contents' : 'none' }}>
            <View />
          </div>
        )
      })}
    </AppShell>
  )
}
