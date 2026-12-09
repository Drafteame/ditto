// UI actions that span several stores. Plain functions, so any component can
// call them without receiving them as props.
import * as api from './api'
import { createEditMockState, createNewMockState, mockStateFromLogEntry } from './mockDraft'
import { areaOf, useAppUiStore } from './stores/useAppUiStore'
import type { LogKind } from './logStream'
import { useLogStore } from './stores/useLogStore'
import { useMockStore } from './stores/useMockStore'
import { showToast } from './stores/useToastStore'
import type { EventTemplate, LogEvent } from './types'
import { useEventTemplateStore } from './stores/useEventTemplateStore'
import { useSequenceStore } from './stores/useSequenceStore'
import { draftFromEvent, requiredTemplateVariables } from './templateDraft'
import { reportDispatch, templateDispatchError } from './dispatchToast'
import { errorMessage } from './errors'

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
export async function saveLogEntryAsMock(summary: LogEvent) {
  let entry: LogEvent
  try {
    entry = await api.fetchLogDetail(summary.id)
  } catch (err) {
    showToast(`This event is no longer available: ${errorMessage(err)}`, 'warn')
    return
  }
  const result = mockStateFromLogEntry(entry)
  if ('error' in result) {
    showToast(result.error, 'warn')
    return
  }
  useAppUiStore.getState().setModalState(result.state)
}

/** Opens the mock editor for a request no mock answered, with its method, path and query. */
export function createMockForRequest(entry: LogEvent) {
  useAppUiStore.getState().setModalState(createNewMockState(entry.method, entry.path, 200))
}

export function createMock() {
  useAppUiStore.getState().setModalState(createNewMockState('GET', '', 200))
}

export function editMock(id: string) {
  const mock = useMockStore.getState().mocks.find(m => m.source === id)
  if (!mock) {
    showToast(`Mock ${id} no longer exists`, 'warn')
    return
  }
  useAppUiStore.getState().setModalState(createEditMockState(mock))
}

/** Re-reads the mock files from disk. */
export async function reloadMocks() {
  try {
    await useMockStore.getState().reloadMocks()
  } catch (err) {
    showToast(`Failed to reload mocks: ${errorMessage(err)}`, 'warn')
  }
}

/**
 * Clears one area's log, HTTP requests or socket events, here and on the
 * server, so it stays clear after a reload.
 */
export function clearLog(kind: LogKind) {
  useLogStore.getState().clearLog(kind)
  api.clearLogs(kind).catch((err: unknown) => {
    showToast(`Failed to clear the server log: ${errorMessage(err)}`, 'warn')
  })
}

/** Clears the log of the area on screen (Cmd+L). */
export function clearActiveLog() {
  clearLog(areaOf(useAppUiStore.getState().activeView) === 'http' ? 'http' : 'socket')
}

/** Closes the event drawer. Modals close themselves on Escape first. */
export function closeDrawer() {
  useLogStore.getState().selectLog(null)
}

/** A socket event worth sending again or keeping: what was sent, and where. */
export interface SocketEventCopy {
  channel: string
  payload: unknown
  adapter?: string
  type_name?: string
}

/** Opens the event template editor with a copy of an event. */
export function saveAsTemplate(event: SocketEventCopy) {
  useEventTemplateStore.getState().setDraft(draftFromEvent(event))
  useAppUiStore.getState().setActiveView('templates')
}

/** Reloads the timelines and shows them, with id open in the player when given. */
export async function openTimelines(id?: string) {
  await useSequenceStore.getState().loadSequences()
  if (id) useSequenceStore.getState().setOpenId(id)
  useAppUiStore.getState().setActiveView('sequences')
}

/** Sends an event to its channel again. */
export async function resendSocketEvent(event: SocketEventCopy) {
  try {
    const result = await api.dispatchSocketEvent({ channel: event.channel, payload: event.payload, adapter: event.adapter, type_name: event.type_name })
    reportDispatch(result, event.channel)
  } catch (err) {
    showToast(`Resend failed: ${errorMessage(err)}`, 'warn')
  }
}

/**
 * Sends a template with its variables' defaults. A template that needs
 * values opens in the Sockets view's template form instead.
 */
export async function sendTemplate(template: EventTemplate) {
  const required = requiredTemplateVariables(template)
  if (required.length) {
    useEventTemplateStore.getState().requestTemplate(template.id)
    useAppUiStore.getState().setActiveView('sockets')
    showToast(`Fill in ${required.join(', ')} to send ${template.name}`)
    return
  }
  const vars = Object.fromEntries((template.variables ?? []).filter(variable => variable.default).map(variable => [variable.name, variable.default]))
  try {
    reportDispatch(await useEventTemplateStore.getState().dispatchTemplate(template.id, vars), template.channel)
  } catch (err) {
    showToast(templateDispatchError(err), 'warn')
  }
}
