import type { ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { createMock, editMock, saveLogEntryAsMock } from '../actions'
import { areaOf, useAppUiStore } from '../stores/useAppUiStore'
import { useLogStore } from '../stores/useLogStore'
import { useMockStore } from '../stores/useMockStore'
import { Header } from './Header'
import { UpdateBanner } from './UpdateBanner'
import { Sidebar, CollapsedSidebarRail } from './sidebar/Sidebar'
import { Drawer } from './Drawer'
import { RealtimeTabs } from './RealtimeTabs'
import { MockEditorModal } from './MockEditorModal'
import { ConnectModal } from './ConnectModal'
import { SettingsModal } from './SettingsModal'
import { ToastContainer } from './ToastContainer'

// Fixed for the page's lifetime.
const isDesktop = new URLSearchParams(window.location.search).get('desktop') === '1'
const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)

/** The page frame around the active view: header, the area's sidebar and tabs, drawer and overlays. */
export function AppShell({ children }: { children: ReactNode }) {
  const { mocks, serverInfo, loadMocks } = useMockStore(useShallow(state => ({
    mocks: state.mocks,
    serverInfo: state.serverInfo,
    loadMocks: state.loadMocks,
  })))
  const { connected, selectedEntry, gapNotice, selectLog, setGapNotice } = useLogStore(useShallow(state => ({
    connected: state.connected,
    selectedEntry: state.selectedEntry,
    gapNotice: state.gapNotice,
    selectLog: state.selectLog,
    setGapNotice: state.setGapNotice,
  })))
  const ui = useAppUiStore()
  const area = areaOf(ui.activeView)

  return (
    <>
      <Header
        version={serverInfo?.version || ''}
        connected={connected}
        isDesktop={isDesktop}
        onShowConnect={() => ui.setConnectOpen(true)}
        onShowSettings={() => ui.setSettingsOpen(true)}
        onToggleSidebar={ui.toggleSidebarOpen}
      />

      {ui.updateInfo && <UpdateBanner info={ui.updateInfo} onDismiss={() => ui.setUpdateInfo(null)} />}
      {gapNotice && <div className="log-gap-banner" role="status">
        <span>{gapNotice}</span>
        <button type="button" onClick={() => setGapNotice(null)} aria-label="Dismiss event history notice">Dismiss</button>
      </div>}

      <main className="flex flex-1 overflow-hidden min-h-0">
        {ui.sidebarCollapsed && <CollapsedSidebarRail onExpand={() => ui.setSidebarCollapsed(false)} />}
        <Sidebar
          area={area}
          open={ui.sidebarOpen}
          collapsed={ui.sidebarCollapsed}
          mocks={mocks}
          serverInfo={serverInfo}
          onClose={() => ui.setSidebarOpen(false)}
          onCollapse={() => ui.setSidebarCollapsed(true)}
          onMocksChanged={loadMocks}
          onEditMock={editMock}
          onCreateMock={createMock}
        />
        <section className="flex-1 flex flex-col min-w-0 min-h-0">
          {area === 'realtime' && <RealtimeTabs />}
          {children}
        </section>
        {selectedEntry && <button type="button" className="drawer-backdrop" aria-label="Close event inspector" onClick={() => selectLog(null)} />}
        {selectedEntry && (
          <Drawer
            entry={selectedEntry}
            width={ui.drawerWidth}
            onResize={ui.setDrawerWidth}
            onClose={() => selectLog(null)}
            onSaveAsMock={saveLogEntryAsMock}
          />
        )}
      </main>

      {ui.modalState && (
        <MockEditorModal
          key={ui.modalState.editingId ?? 'new'}
          state={ui.modalState}
          onClose={() => ui.setModalState(null)}
          onSaved={loadMocks}
        />
      )}
      {ui.connectOpen && <ConnectModal serverInfo={serverInfo} showQR={!isMobile} onClose={() => ui.setConnectOpen(false)} />}
      {ui.settingsOpen && <SettingsModal serverInfo={serverInfo} onClose={() => ui.setSettingsOpen(false)} />}

      <ToastContainer />
    </>
  )
}
