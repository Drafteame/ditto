import type { Mock, ServerInfo } from '../../types'
import { ChevronRight, X } from '../icons'
import { PortPanel } from './PortPanel'
import { TargetPanel } from './TargetPanel'
import { ConnectPanel } from './ConnectPanel'
import { SavedChannelsPanel } from './SavedChannelsPanel'
import { MocksPanel } from './MocksPanel'

interface SidebarProps {
  open: boolean
  collapsed: boolean
  mocks: Mock[]
  serverInfo: ServerInfo | null
  onClose: () => void
  onCollapse: () => void
  onMocksChanged: () => void
  onEditMock: (id: string) => void
  onCreateMock: () => void
}

export function Sidebar({
  open,
  collapsed,
  mocks,
  serverInfo,
  onClose,
  onCollapse,
  onMocksChanged,
  onEditMock,
  onCreateMock,
}: SidebarProps) {
  return (
    <>
      {/* Overlay for mobile */}
      <div
        className={`fixed inset-0 bg-black/50 z-40 md:hidden ${open ? 'block' : 'hidden'}`}
        onClick={onClose}
      />
      <aside
        className={`
          w-[300px] min-w-[300px] border-r border-line bg-bg-1 flex flex-col overflow-hidden flex-shrink-0
          max-md:fixed max-md:left-[-320px] max-md:top-0 max-md:h-screen max-md:z-50 max-md:transition-[left] max-md:duration-200
          ${open ? 'max-md:!left-0 max-md:shadow-lg' : ''}
          ${collapsed ? 'md:hidden' : ''}
        `}
      >
        {/* Close button (mobile) */}
        <div className="hidden max-md:flex justify-end px-2 pt-2">
          <button type="button" className="btn ghost icon" onClick={onClose} aria-label="Close sidebar">
            <X />
          </button>
        </div>

        <PortPanel serverInfo={serverInfo} onCollapse={onCollapse} />
        <TargetPanel serverInfo={serverInfo} onChanged={onMocksChanged} />
        <ConnectPanel serverInfo={serverInfo} />
        <MocksPanel
          mocks={mocks}
          onMocksChanged={onMocksChanged}
          onEditMock={onEditMock}
          onCreateMock={onCreateMock}
        />
        <SavedChannelsPanel />
      </aside>
    </>
  )
}

export function CollapsedSidebarRail({ onExpand }: { onExpand: () => void }) {
  return (
    <div className="sidebar-rail max-md:hidden">
      <button
        type="button"
        onClick={onExpand}
        data-tip="Expand sidebar (⌘\)"
        data-tip-side="right"
        aria-label="Expand sidebar"
      >
        <ChevronRight />
      </button>
    </div>
  )
}

// --- Port Panel ---
