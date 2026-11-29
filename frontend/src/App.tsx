import { useEffect } from 'react'
import * as api from './api'
import { closeDrawer } from './actions'
import { useAppShortcuts } from './hooks/useAppShortcuts'
import { loadAll, startLiveUpdates } from './live'
import { useAppUiStore } from './stores/useAppUiStore'
import { useLogStore } from './stores/useLogStore'
import { AppShell } from './components/AppShell'
import { LogPanel } from './components/LogPanel'
import { EventTemplatesPanel } from './components/EventTemplatesPanel'
import { SequencesPanel } from './components/SequencesPanel'
import { SocketsPanel } from './components/sockets/SocketsPanel'
import { RecordingsView } from './views/RecordingsView'

const views = { requests: LogPanel, sockets: SocketsPanel, templates: EventTemplatesPanel, sequences: SequencesPanel, recordings: RecordingsView }
const viewNames = Object.keys(views) as (keyof typeof views)[]

// Store actions are stable, so they can be read once.
const { setUpdateInfo, toggleSidebarOpen, toggleSidebarCollapsed } = useAppUiStore.getState()
const { clearLog } = useLogStore.getState()

export default function App() {
  const activeView = useAppUiStore(state => state.activeView)

  useEffect(() => {
    loadAll()
    api.fetchUpdateCheck().then(data => {
      if (data.available) setUpdateInfo(data)
    }, () => {})
    return startLiveUpdates()
  }, [])

  useAppShortcuts({
    onEscape: closeDrawer,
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
