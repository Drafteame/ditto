import { memo } from 'react'
import { openLogEntry, saveLogEntryAsMock } from '../actions'
import { useLogStore } from '../stores/useLogStore'
import { useMockStore } from '../stores/useMockStore'
import { LogPanel } from '../components/LogPanel'

export const RequestsView = memo(function RequestsView() {
  const logEntries = useLogStore(state => state.logEntries)
  const selectedLogId = useLogStore(state => state.selectedLogId)
  const serverInfo = useMockStore(state => state.serverInfo)

  return (
    <LogPanel
      entries={logEntries}
      serverInfo={serverInfo}
      selectedId={selectedLogId}
      onSelect={openLogEntry}
      onSaveAsMock={saveLogEntryAsMock}
    />
  )
})
