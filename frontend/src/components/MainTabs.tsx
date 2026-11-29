import { useAppUiStore, type MainView } from '../stores/useAppUiStore'
import { useChannelModeStore } from '../stores/useChannelModeStore'
import { useEventTemplateStore } from '../stores/useEventTemplateStore'
import { useRecordingStore } from '../stores/useRecordingStore'
import { useSequenceStore } from '../stores/useSequenceStore'
import { useSocketStore } from '../stores/useSocketStore'

export function MainTabs() {
  const activeView = useAppUiStore(state => state.activeView)
  const onChange = useAppUiStore(state => state.setActiveView)
  const connectedClientCount = useSocketStore(state => state.connectedClients.length)
  const channelCount = useChannelModeStore(state => Object.keys(state.modes).length)
  const eventTemplateCount = useEventTemplateStore(state => state.templates.length)
  const sequenceCount = useSequenceStore(state => state.sequences.length)
  const recordingCount = useRecordingStore(state => state.recordings?.length ?? 0)
  const tab = (view: MainView) => ({ className: activeView === view ? 'active' : '', onClick: () => onChange(view) })

  return (
    <div className="main-tabs">
      <button type="button" {...tab('requests')}>
        Requests
      </button>
      <button type="button" {...tab('sockets')}>
        Sockets
        <span className="c" title={`${connectedClientCount} connected, ${channelCount} saved`}>
          {channelCount || connectedClientCount}
        </span>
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
