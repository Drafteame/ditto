import { memo, useMemo, useState } from 'react'
import { useChannelModeStore } from '../../stores/useChannelModeStore'
import { useMockStore } from '../../stores/useMockStore'
import { useSocketStore } from '../../stores/useSocketStore'
import { Braces, Radio, Refresh } from '../icons'
import { ChannelModes } from './ChannelModes'
import { ManualDispatch } from './ManualDispatch'
import { SchemaPacksModal } from './SchemaPacksModal'
import { SocketLog } from './SocketLog'
import { TemplateDispatch } from './TemplateDispatch'

/** The Sockets tab: connected clients, channel modes, dispatch and the socket log. */
export const SocketsPanel = memo(function SocketsPanel() {
  const clients = useSocketStore(state => state.connectedClients)
  const loading = useSocketStore(state => state.loading)
  const error = useSocketStore(state => state.error)
  const onRefresh = useSocketStore(state => state.loadClients)
  const serverInfo = useMockStore(state => state.serverInfo)
  const channelModes = useChannelModeStore(state => state.modes)
  // The dispatcher's channel also shows in the channel modes list, so the
  // draft lives here.
  const [channel, setChannel] = useState('')
  const [schemaModalOpen, setSchemaModalOpen] = useState(false)

  const subscribedChannels = useMemo(() => {
    const set = new Set<string>()
    clients.forEach(client => client.subscriptions.forEach(item => set.add(item)))
    return set
  }, [clients])
  const visibleChannels = useMemo(() => {
    const set = new Set([...subscribedChannels, ...Object.keys(channelModes)])
    if (channel.trim()) set.add(channel.trim())
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [channel, subscribedChannels, channelModes])
  const scheme = serverInfo?.https ? 'wss' : 'ws'
  const wsUrl = serverInfo ? `${scheme}://localhost:${serverInfo.port}` : ''

  return (
    <section className="socket-panel">
      <div className="socket-head">
        <div className="socket-title">
          <Radio />
          <span>Sockets</span>
          <span className="socket-count">{clients.length}</span>
        </div>
        <div className="socket-url" title={wsUrl}>
          {wsUrl || 'Waiting for server info'}
        </div>
        <button type="button" className="btn ghost" onClick={onRefresh} disabled={loading}>
          <Refresh /> Refresh
        </button>
        <button type="button" className="btn ghost" onClick={() => setSchemaModalOpen(true)}>
          <Braces /> Schemas
        </button>
      </div>

      <div className="socket-body">
        {error && <div className="socket-error socket-error-banner">{error}</div>}
        <div className="socket-grid">
          <ChannelModes channels={visibleChannels} />
          <ManualDispatch channel={channel} onChannelChange={setChannel} visibleChannels={visibleChannels} />
          <TemplateDispatch />
        </div>
        <SocketLog />
      </div>

      {schemaModalOpen && <SchemaPacksModal onClose={() => setSchemaModalOpen(false)} />}
    </section>
  )
})
