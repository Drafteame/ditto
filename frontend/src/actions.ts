// UI actions that span several stores. Plain functions, so any component can
// call them without receiving them as props.
import * as api from './api'
import { createEditMockState, createNewMockState, mockStateFromLogEntry } from './mockDraft'
import { useAppUiStore } from './stores/useAppUiStore'
import { useLogStore } from './stores/useLogStore'
import { useMockStore } from './stores/useMockStore'
import { showToast } from './stores/useToastStore'
import type { LogEntry } from './types'

/** Selects a log event and loads its full detail into the drawer. */
export function openLogEntry(id: string | null) {
  const log = useLogStore.getState()
  log.selectLog(id)
  if (!id || useLogStore.getState().selectedEntry) return
  api.fetchLogDetail(id).then(entry => {
    if (useLogStore.getState().selectedLogId === id) log.setSelectedEntry(entry)
  }, () => {
    if (useLogStore.getState().selectedLogId === id) {
      log.setGapNotice('This event is no longer retained. Its summary remains available in the log history.')
    }
  })
}

/** Opens the mock editor pre-filled from a logged response. */
export async function saveLogEntryAsMock(summary: LogEntry) {
  let entry: LogEntry
  try {
    entry = await api.fetchLogDetail(summary.id)
  } catch (err) {
    showToast(`This event is no longer available: ${(err as Error).message}`, 'warn')
    return
  }
  const result = mockStateFromLogEntry(entry)
  if ('error' in result) {
    showToast(result.error, 'warn')
    return
  }
  useAppUiStore.getState().setModalState(result.state)
}

export function createMock() {
  useAppUiStore.getState().setModalState(createNewMockState('GET', '', 200))
}

export function editMock(id: string) {
  const mock = useMockStore.getState().mocks.find(m => m.source === id)
  if (mock) useAppUiStore.getState().setModalState(createEditMockState(mock))
}

/** Re-reads the mock files from disk. */
export async function reloadMocks() {
  try {
    await useMockStore.getState().reloadMocks()
  } catch (err) {
    showToast(`Failed to reload mocks: ${(err as Error).message}`, 'warn')
  }
}

/** Closes the topmost layer only: the mock editor, then the QR code, then the event drawer. */
export function closeTopLayer() {
  const ui = useAppUiStore.getState()
  if (ui.modalState) ui.setModalState(null)
  else if (ui.qrOpen) ui.setQrOpen(false)
  else useLogStore.getState().selectLog(null)
}
