import { useCallback } from 'react'
import * as api from '../api'
import { useAppUiStore, areaOf } from '../stores/useAppUiStore'
import { useSocketStore } from '../stores/useSocketStore'
import { LogoMark, QR, Globe, Menu, Settings } from './icons'

interface HeaderProps {
  version: string
  connected: boolean
  isDesktop: boolean
  onShowConnect: () => void
  onShowSettings: () => void
  onToggleSidebar: () => void
}

export function Header({
  version,
  connected,
  isDesktop,
  onShowConnect,
  onShowSettings,
  onToggleSidebar,
}: HeaderProps) {
  const handleOpenBrowser = useCallback(() => {
    void api.openInBrowser()
  }, [])

  return (
    <header className="h-[52px] flex items-center gap-2.5 px-3.5 border-b border-line bg-bg-1 flex-shrink-0">
      <button
        type="button"
        onClick={onToggleSidebar}
        data-tip="Toggle sidebar (⌘\)"
        data-tip-side="bottom"
        aria-label="Toggle sidebar"
        className="btn ghost icon md:hidden"
      >
        <Menu />
      </button>

      <div className="flex items-center gap-2.5">
        <LogoMark size={26} />
        <span className="font-bold text-[15px] tracking-[0.01em] text-fg-0 max-md:hidden">Ditto</span>
        {version && (
          <span className="font-mono text-[11px] text-fg-3 px-1.5 py-0.5 border border-line rounded-xs max-md:hidden">
            {version}
          </span>
        )}
      </div>

      <span className={`pill ${connected ? 'ok' : 'err'}`} title={connected ? 'Connected to Ditto' : 'Disconnected from Ditto'}>
        <span className="dot" />
        <span className="max-md:hidden">{connected ? 'Connected' : 'Disconnected'}</span>
      </span>

      <AreaSwitch />

      <div className="flex-1" />

      <div className="flex items-center gap-1.5">
        {isDesktop && (
          <button
            aria-label="Open in browser"
            type="button"
            onClick={handleOpenBrowser}
            data-tip="Open dashboard in your browser"
            data-tip-side="bottom"
            className="btn ghost"
          >
            <Globe />
            <span className="max-md:hidden">Browser</span>
          </button>
        )}
        <button
          aria-label="Connect your app"
          type="button"
          onClick={onShowConnect}
          data-tip="URLs and QR code to point your app at Ditto"
          data-tip-side="bottom"
          data-tip-align="end"
          className="btn ghost"
        >
          <QR />
          <span className="max-md:hidden">Connect</span>
        </button>
        <button
          aria-label="Settings"
          type="button"
          onClick={onShowSettings}
          data-tip="Port and server settings"
          data-tip-side="bottom"
          data-tip-align="end"
          className="btn ghost icon"
        >
          <Settings />
        </button>
      </div>
    </header>
  )
}

/** Switches between the HTTP and Realtime areas. */
function AreaSwitch() {
  const area = useAppUiStore(state => areaOf(state.activeView))
  const setArea = useAppUiStore(state => state.setArea)
  const clientCount = useSocketStore(state => state.connectedClients.length)

  return (
    <div className="area-switch" role="group" aria-label="Area">
      <button type="button" aria-pressed={area === 'http'} onClick={() => setArea('http')}>
        HTTP
      </button>
      <button
        type="button"
        aria-pressed={area === 'realtime'}
        onClick={() => setArea('realtime')}
        title={`${clientCount} app${clientCount === 1 ? '' : 's'} connected over WebSocket`}
      >
        Realtime
        {clientCount > 0 && <span className="live-count">{clientCount}</span>}
      </button>
    </div>
  )
}
