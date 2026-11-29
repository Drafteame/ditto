import { useAppUiStore, type RealtimeView } from '../stores/useAppUiStore'
import { useEventTemplateStore } from '../stores/useEventTemplateStore'
import { useRecordingStore } from '../stores/useRecordingStore'
import { useSequenceStore } from '../stores/useSequenceStore'
import { useSocketStore } from '../stores/useSocketStore'

/** The views inside the Realtime area. */
export function RealtimeTabs() {
  const activeView = useAppUiStore(state => state.activeView)
  const onChange = useAppUiStore(state => state.setActiveView)
  const connectedClientCount = useSocketStore(state => state.connectedClients.length)
  const eventTemplateCount = useEventTemplateStore(state => state.templates.length)
  const sequenceCount = useSequenceStore(state => state.sequences.length)
  const recordingCount = useRecordingStore(state => state.recordings?.length ?? 0)
  const tab = (view: RealtimeView) => ({
    className: activeView === view ? 'active' : '',
    'aria-pressed': activeView === view,
    onClick: () => onChange(view),
  })

  return (
    <div className="main-tabs" role="group" aria-label="Realtime views">
      <button type="button" {...tab('sockets')}>
        Sockets
        <span className="c" title={`${connectedClientCount} connected`}>{connectedClientCount}</span>
      </button>
      <button type="button" {...tab('templates')}>
        Event Templates
        <span className="c">{eventTemplateCount}</span>
      </button>
      <button type="button" {...tab('sequences')}>
        Sequences
        <span className="c">{sequenceCount}</span>
      </button>
      <button type="button" {...tab('recordings')}>
        Recordings
        <span className="c">{recordingCount}</span>
      </button>
    </div>
  )
}
