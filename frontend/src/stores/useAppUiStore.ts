import { create } from 'zustand'
import type { MockEditorState } from '../mockDraft'
import type { UpdateInfo } from '../types'

export type RealtimeView = 'sockets' | 'templates' | 'sequences' | 'recordings'
export type MainView = 'requests' | RealtimeView
/** The app's two areas: HTTP is the request log, Realtime the socket views. */
export type Area = 'http' | 'realtime'

export function areaOf(view: MainView): Area {
  return view === 'requests' ? 'http' : 'realtime'
}

interface AppUiStore {
  activeView: MainView
  /** The Realtime view to return to when switching back to that area. */
  realtimeView: RealtimeView
  sidebarOpen: boolean
  sidebarCollapsed: boolean
  drawerWidth: number
  updateInfo: UpdateInfo | null
  modalState: MockEditorState | null
  connectOpen: boolean
  settingsOpen: boolean
  setActiveView: (view: MainView) => void
  setArea: (area: Area) => void
  setSidebarOpen: (open: boolean) => void
  toggleSidebarOpen: () => void
  setSidebarCollapsed: (collapsed: boolean) => void
  toggleSidebarCollapsed: () => void
  setDrawerWidth: (width: number) => void
  setUpdateInfo: (info: UpdateInfo | null) => void
  setModalState: (state: MockEditorState | null) => void
  setConnectOpen: (open: boolean) => void
  setSettingsOpen: (open: boolean) => void
}

export const useAppUiStore = create<AppUiStore>((set) => ({
  activeView: 'requests',
  realtimeView: 'sockets',
  sidebarOpen: false,
  sidebarCollapsed: false,
  drawerWidth: 480,
  updateInfo: null,
  modalState: null,
  connectOpen: false,
  settingsOpen: false,

  setActiveView: (activeView) => set(activeView === 'requests' ? { activeView } : { activeView, realtimeView: activeView }),
  setArea: (area) => set(state => ({ activeView: area === 'http' ? 'requests' : state.realtimeView })),
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  toggleSidebarOpen: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  toggleSidebarCollapsed: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
  setDrawerWidth: (drawerWidth) => set({ drawerWidth }),
  setUpdateInfo: (updateInfo) => set({ updateInfo }),
  setModalState: (modalState) => set({ modalState }),
  setConnectOpen: (connectOpen) => set({ connectOpen }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
}))
