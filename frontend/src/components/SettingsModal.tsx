import type { ServerInfo } from '../types'
import { X } from './icons'
import { Modal } from './Modal'
import { PortPanel } from './PortPanel'

/** Server settings that rarely change: the port, plus HTTPS and where mocks live. */
export function SettingsModal({ serverInfo, onClose }: { serverInfo: ServerInfo | null; onClose: () => void }) {
  return (
    <Modal label="Settings" onClose={onClose} style={{ width: 460 }}>
      <div className="modal-head">
        <h2>Settings</h2>
        <div className="flex-1" />
        <button type="button" className="btn ghost icon" onClick={onClose} aria-label="Close">
          <X />
        </button>
      </div>
      <div className="modal-body">
        <div className="settings-list">
          <label htmlFor="settings-port">Port</label>
          <PortPanel serverInfo={serverInfo} />
          <span>HTTPS</span>
          <span>{serverInfo?.https ? 'On, with a self-signed certificate' : <>Off. Start Ditto with <code>--https</code> to turn it on.</>}</span>
          <span>Mocks folder</span>
          <code>{serverInfo?.mocks_dir || '—'}</code>
          <span>Version</span>
          <code>{serverInfo?.version || '—'}</code>
        </div>
      </div>
    </Modal>
  )
}
