import { memo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { LogEntry, ServerInfo } from '../types'
import { useEventTemplateStore } from '../stores/useEventTemplateStore'
import { useSchemaStore } from '../stores/useSchemaStore'
import { useSequenceStore } from '../stores/useSequenceStore'
import { SequencesPanel } from '../components/SequencesPanel'

interface SequencesViewProps {
  serverInfo: ServerInfo | null
  selectedLogId: string | null
  onSelectLog: (id: string | null) => void
  onSaveAsMock: (entry: LogEntry) => void
  showToast: (message: string, kind?: 'warn') => void
}

export const SequencesView = memo(function SequencesView({
  showToast,
}: SequencesViewProps) {
  const eventTemplates = useEventTemplateStore(state => state.templates)
  const schemaTypes = useSchemaStore(state => state.types)
  const {
    sequences,
    playerStates,
    waitingEvents,
    sequencesLoading,
    sequencesError,
  } = useSequenceStore(useShallow(state => ({
    sequences: state.sequences,
    playerStates: state.playerStates,
    waitingEvents: state.waitingEvents,
    sequencesLoading: state.loading,
    sequencesError: state.error,
  })))
  const {
    loadSequences,
    saveSequence,
    deleteSequence,
    playSequence,
    pauseSequence,
    stopSequence,
    seekSequence,
    setSequenceSpeed,
  } = useSequenceStore(useShallow(state => ({
    loadSequences: state.loadSequences,
    saveSequence: state.saveSequence,
    deleteSequence: state.deleteSequence,
    playSequence: state.playSequence,
    pauseSequence: state.pauseSequence,
    stopSequence: state.stopSequence,
    seekSequence: state.seekSequence,
    setSequenceSpeed: state.setSequenceSpeed,
  })))

  // Player transport errors (an unknown sequence, a conflict with its
  // current state) are shown instead of becoming unhandled rejections.
  const report = (action: string, request: Promise<unknown>): Promise<void> =>
    request.then(() => {}, err => showToast(`${action} failed: ${(err as Error).message}`, 'warn'))

  return (
    <SequencesPanel
      sequences={sequences}
      templates={eventTemplates}
      schemaTypes={schemaTypes}
      playerStates={playerStates}
      waitingEvents={waitingEvents}
      loading={sequencesLoading}
      error={sequencesError}
      onRefresh={loadSequences}
      onSave={saveSequence}
      onDelete={deleteSequence}
      onPlay={id => report('Play', playSequence(id))}
      onPause={id => report('Pause', pauseSequence(id))}
      onStop={id => report('Stop', stopSequence(id))}
      onSeek={(id, step) => report('Seek', seekSequence(id, step))}
      onSpeed={(id, speed) => report('Speed change', setSequenceSpeed(id, speed))}
      showToast={showToast}
    />
  )
})
