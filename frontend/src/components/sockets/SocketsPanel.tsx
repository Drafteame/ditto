import { memo, useMemo, useState } from 'react'
import type { SocketClient } from '../../types'
import { useChannelModeStore } from '../../stores/useChannelModeStore'
import { useAppUiStore } from '../../stores/useAppUiStore'
import { useSocketStore } from '../../stores/useSocketStore'
import { Braces, QR, Radio, Refresh } from '../icons'
import { ChannelModes } from './ChannelModes'
import { ManualDispatch } from './ManualDispatch'
import { SchemaPacksModal } from './SchemaPacksModal'
import { SocketLog } from './SocketLog'
import { TemplateDispatch } from './TemplateDispatch'

/** The Sockets tab: connected apps, channel modes, dispatch and the socket log. */
export const SocketsPanel = memo(function SocketsPanel() {
  const clients = useSocketStore(state => state.connectedClients)
  const loading = useSocketStore(state => state.loading)
  const error = useSocketStore(state => state.error)
  const onRefresh = useSocketStore(state => state.loadClients)
  const setConnectOpen = useAppUiStore(state => state.setConnectOpen)
  const channelModes = useChannelModeStore(state => state.modes)
  const [channel, setChannel] = useState('')
  const [schemaModalOpen, setSchemaModalOpen] = useState(false)

  const subscribedChannels = useMemo(() => {
    const set = new Set<string>()
    clients.forEach(client => client.subscriptions.forEach(item => set.add(item)))
    return set
  }, [clients])
  // Subscribed and saved channels only: a channel being typed in the
  // dispatch form is not a channel yet.
  const visibleChannels = useMemo(() => {
    const set = new Set([...subscribedChannels, ...Object.keys(channelModes)])
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [subscribedChannels, channelModes])

  return (
    <section className="socket-panel">
      <div className="socket-head">
        <div className="socket-title">
          <Radio />
          <span>Sockets</span>
          <span className="socket-count">{clients.length}</span>
        </div>
        <div className="flex-1" />
        <button type="button" className="btn ghost" onClick={() => setConnectOpen(true)}>
          <QR /> WebSocket URLs
        </button>
        <button type="button" className="btn ghost" onClick={onRefresh} disabled={loading}>
          <Refresh /> Refresh
        </button>
        <button type="button" className="btn ghost" onClick={() => setSchemaModalOpen(true)}>
          <Braces /> Schemas
        </button>
      </div>

      <div className="socket-body">
        {error && <div className="socket-error socket-error-banner">{error}</div>}
        <ConnectedApps clients={clients} onShowConnect={() => setConnectOpen(true)} />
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

/** Who is connected, with what adapter and to which channels. */
function ConnectedApps({ clients, onShowConnect }: { clients: SocketClient[]; onShowConnect: () => void }) {
  if (clients.length === 0) {
    return (
      <div className="connected-apps empty">
        <b>No app connected.</b> Point your app's WebSocket at Ditto: the{' '}
        <button type="button" className="link" onClick={onShowConnect}>WebSocket URLs</button>{' '}
        list it for each platform. Connected apps and their channels show up here.
      </div>
    )
  }
  return (
    <div className="connected-apps">
      <div className="panel-label">Connected apps</div>
      <ul>
        {clients.map(client => (
          <li key={client.id}>
            <span className="dot" aria-hidden="true" />
            <code title={client.id}>{client.remote_addr || client.id}</code>
            <span className="adapter" title="Protocol adapter, set with ?adapter= in the WebSocket URL">{client.adapter}</span>
            <span className="channels" title={client.subscriptions.join('\n')}>
              {client.subscriptions.length ? client.subscriptions.join(', ') : 'no channels yet'}
            </span>
            {(client.dropped_to_client ?? 0) > 0 && (
              <span className="dropped" title="Events Ditto could not deliver because the app was not reading fast enough">
                {client.dropped_to_client} dropped
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
