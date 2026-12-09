import { useCallback, useEffect, useRef, useState } from 'react'
import type { LogEvent } from '../types'
import * as api from '../api'
import { createMockForRequest, editMock } from '../actions'
import { statusClass } from '../status'
import { findMockSavedFrom } from '../mockDraft'
import { useMockStore } from '../stores/useMockStore'
import { CodeBlock } from './CodeBlock'
import { Alert, Bookmark, Check, Edit, Globe, Plus, X } from './icons'
import { SocketEventInspector } from './SocketEventInspector'
import { DownloadCapture } from './PayloadTools'
import { captureMessage, formatBytes, formatHeaders, prettyJson } from '../payload'

export const DRAWER_MIN_WIDTH = 340
export const DRAWER_MAX_WIDTH = 720

interface DrawerProps {
  entry: LogEvent
  width: number
  onResize: (next: number) => void
  onClose: () => void
  onSaveAsMock: (entry: LogEvent) => void
}

type Tab = 'overview' | 'request' | 'response'

function StatusCell({ status }: { status: number }) {
  return <span className={`st ${statusClass(status)} font-mono text-[12px]`}>{status || '-'}</span>
}

/** Why the mocks for this path did not answer, each linking to its mock. */
function NearMisses({ entry }: { entry: LogEvent }) {
  if (!entry.near_misses?.length) return null
  return (
    <ul className="near-misses">
      {entry.near_misses.map(miss => (
        <li key={miss.mock_id}>
          <button type="button" className="link" onClick={() => editMock(miss.mock_id)} title="Open this mock in the editor">{miss.mock_id}</button> {miss.reason}
        </li>
      ))}
    </ul>
  )
}

function MatchBanner({ entry, target }: { entry: LogEvent; target: string }) {
  if (entry.error) {
    return <div className="match-banner miss"><Alert /><div className="flex-1 min-w-0"><div className="title">Request or response error</div><div className="detail">{entry.error}</div></div></div>
  }
  if (entry.type === 'MOCK') {
    return <div className="match-banner"><Check /><div className="flex-1 min-w-0"><div className="title">Served from a mock</div><div className="detail"><code>{entry.method.toUpperCase()} {entry.path}</code> matched mock {entry.mock_id ? <button type="button" className="link" onClick={() => editMock(entry.mock_id!)} title="Open this mock in the editor">{entry.mock_id}</button> : ''}{entry.sequence_len ? ` · sequence step ${entry.sequence_step}/${entry.sequence_len}` : ''}.</div></div></div>
  }
  if (entry.type === 'PROXY') {
    return <div className="match-banner proxy"><Globe /><div className="flex-1 min-w-0"><div className="title">Forwarded to target</div><div className="detail">No mock matched — response came from <code>{target || 'target unavailable for this event'}</code><NearMisses entry={entry} /></div></div></div>
  }
  if (entry.type === 'SOCKET') {
    return <div className="match-banner proxy"><Globe /><div className="flex-1 min-w-0"><div className="title">Socket event</div><div className="detail">Ditto handled <code>{entry.method}</code> for <code>{entry.path}</code>.</div></div></div>
  }
  if (entry.type === 'MODE') {
    return <div className="match-banner proxy"><Globe /><div className="flex-1 min-w-0"><div className="title">Channel mode changed</div><div className="detail">Ditto applied <code>{entry.method}</code> to channel <code>{entry.path}</code>.</div></div></div>
  }
  if (entry.type === 'RECORD') {
    return <div className="match-banner proxy"><Globe /><div className="flex-1 min-w-0"><div className="title">Recording event</div><div className="detail">Ditto logged <code>{entry.method}</code> for recording <code>{entry.path}</code>.</div></div></div>
  }
  return <div className="match-banner miss"><Alert /><div className="flex-1 min-w-0"><div className="title">No mock, no target</div><div className="detail"><button type="button" className="link" onClick={() => createMockForRequest(entry)}>Create a mock</button> or configure a target URL to handle <code>{entry.path}</code><NearMisses entry={entry} /></div></div></div>
}

function QueryRows({ entry }: { entry: LogEvent }) {
  let url: URL
  try { url = new URL(entry.url || entry.path, window.location.origin) } catch { return <span className="text-fg-3">No query parameters.</span> }
  const rows = [...url.searchParams.entries()]
  if (!rows.length) return <span className="text-fg-3">No query parameters.</span>
  return <div className="log-inspector-kv">{rows.map(([key, value], i) => <div key={`${key}-${i}`}><code>{key}</code><span>{value}</span></div>)}</div>
}

export function Drawer({ entry, width, onResize, onClose, onSaveAsMock }: DrawerProps) {
  const [tab, setTab] = useState<Tab>('overview')
  // The detail fetched for an event, tagged with its id: a result for
  // another event means this one is still loading.
  const [loaded, setLoaded] = useState<{ id: string } & ({ state: 'ready'; detail: LogEvent } | { state: 'expired' | 'error' }) | null>(null)
  const current = loaded?.id === entry.id ? loaded : null
  const detailState = current?.state ?? 'loading'
  const detail = current?.state === 'ready' ? current.detail : null
  const drawerRef = useRef<HTMLElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    api.fetchLogDetail(entry.id, controller.signal).then(value => {
      if (!controller.signal.aborted) setLoaded({ id: entry.id, state: 'ready', detail: value })
    }, error => {
      if (controller.signal.aborted) return
      setLoaded({ id: entry.id, state: error instanceof api.ApiError && error.status === 404 ? 'expired' : 'error' })
    })
    return () => controller.abort()
  }, [entry.id])

  // A non-modal panel: the page beside it stays usable on wide screens, so
  // focus is not trapped. It moves in when the drawer opens and goes back
  // when it closes; Escape is the app-wide shortcut.
  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    drawerRef.current?.focus()
    return () => {
      if (previouslyFocused?.isConnected) previouslyFocused.focus()
    }
  }, [])

  const handleDragStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const startW = width
    const onMove = (ev: MouseEvent) => onResize(Math.max(DRAWER_MIN_WIDTH, Math.min(DRAWER_MAX_WIDTH, startW - (ev.clientX - startX))))
    const onUp = () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }, [width, onResize])

  const shown = detail ?? entry
  const mocks = useMockStore(state => state.mocks)
  const savedMock = shown.type === 'PROXY' || shown.type === 'MISS' ? findMockSavedFrom(mocks, shown.method, shown.path) : null
  const method = shown.method.toUpperCase()
  const target = shown.target || ''
  const requestHeaders = formatHeaders(shown.request_headers)
  const responseHeaders = formatHeaders(shown.response_headers)
  const requestNotice = captureMessage(shown.request_payload, 'Request')
  const responseNotice = captureMessage(shown.response_payload, 'Response')

  return (
    <aside ref={drawerRef} className="drawer" style={{ width }} role="dialog" aria-label={`${shown.type} event details`} tabIndex={-1}>
      <div className="resize-handle left" onMouseDown={handleDragStart} title="Drag to resize" />
      <div className="drawer-head">
        <div className="row">
          <span className={`tag-type ${shown.type}`}>{shown.type}</span>
          <span className={`method ${method}`}>{method}</span>
          <StatusCell status={shown.status} />
          <div className="flex-1" />
          {shown.type === 'MOCK' && shown.mock_id && <button type="button" className="btn ghost" style={{ height: 24, padding: '0 8px', fontSize: 11 }} onClick={() => editMock(shown.mock_id!)} title="Open the mock that served this request"><Edit /> Edit mock</button>}
          {shown.type === 'MISS' && !savedMock && <button type="button" className="btn ghost" style={{ height: 24, padding: '0 8px', fontSize: 11 }} onClick={() => createMockForRequest(shown)} title="Create a mock for this request"><Plus /> Mock</button>}
          {savedMock && <button type="button" className="btn ghost" style={{ height: 24, padding: '0 8px', fontSize: 11 }} onClick={() => editMock(savedMock.source)} title="A mock for this request already exists; open it"><Edit /> Edit mock</button>}
          {shown.type === 'PROXY' && !savedMock && detailState === 'ready' && detail && <button type="button" className="btn ghost" style={{ height: 24, padding: '0 8px', fontSize: 11 }} onClick={() => onSaveAsMock(detail)} title="Save as mock"><Bookmark /> Save</button>}
          <button type="button" className="btn ghost icon" onClick={onClose} aria-label="Close drawer"><X /></button>
        </div>
        <div className="drawer-path">{shown.path}</div>
        <div className="drawer-meta"><span className="k">Time</span><span className="v">{shown.timestamp}</span><span className="k">Duration</span><span className="v">{shown.duration_ms}ms</span></div>
      </div>

      <div style={{ padding: '12px 14px 0' }}><MatchBanner entry={shown} target={target} /></div>
      {detailState === 'loading' && <div className="log-detail-state">Loading retained event details…</div>}
      {detailState === 'expired' && <div className="log-detail-state warn">Detailed event data expired or is no longer retained. Showing the live event copy where available.</div>}
      {detailState === 'error' && <div className="log-detail-state warn">Could not load retained event details. Check the connection and select the event again.</div>}

      {shown.type === 'SOCKET' ? <SocketEventInspector key={shown.id} entry={shown} /> : <>
      <div className="tabs">
        {(['overview', 'request', 'response'] as const).map(name => <button type="button" key={name} className={tab === name ? 'active' : ''} onClick={() => setTab(name)}>{name[0].toUpperCase() + name.slice(1)}</button>)}
      </div>
      <div className="drawer-body">
        {tab === 'overview' && <div className="log-overview">
          <div><span>URL</span><code>{shown.url || shown.path}</code></div>
          <div><span>Host</span><code>{shown.host || '—'}</code></div>
          <div><span>Remote address</span><code>{shown.remote_addr || '—'}</code></div>
          <div><span>Protocol</span><code>{shown.protocol || '—'}</code></div>
          <div><span>Target used</span><code>{shown.target || '—'}</code></div>
          {shown.type === 'MOCK' && <div><span>Mock</span><code>{shown.mock_id}{shown.sequence_len ? ` · step ${shown.sequence_step}/${shown.sequence_len}` : ''}</code></div>}
          {shown.error && <div className="error"><span>Error</span><code>{shown.error}</code></div>}
          <div className="log-overview-section"><b>Query parameters</b><QueryRows entry={shown} /></div>
        </div>}

        {tab === 'request' && <div className="log-inspector-content">
          {requestNotice && <div className={`capture-notice ${shown.request_payload?.capture_status}`}>{requestNotice}</div>}
          <div className="log-inspector-section"><b>Query parameters</b><QueryRows entry={shown} /></div>
          {!!shown.request_form_fields && <div className="log-inspector-section"><b>Form fields</b>{shown.request_forms_truncated && <span className="capture-notice truncated">Some form fields were only partially captured.</span>}<div className="log-inspector-kv">{Object.entries(shown.request_form_fields).flatMap(([name, values]) => values.map((value, i) => <div key={`${name}-${i}`}><code>{name}</code><span>{value}</span></div>))}</div></div>}
          {!!shown.request_files?.length && <div className="log-inspector-section"><b>Uploaded files</b><div className="log-inspector-kv">{shown.request_files.map((file, i) => <div key={`${file.name}-${i}`}><code>{file.name}</code><span>{file.content_type || 'unknown type'} · {formatBytes(file.size_bytes)} · {file.capture_status}</span></div>)}</div></div>}
          {shown.request_body && <CodeBlock key={`req-${shown.id}`} text={shown.request_body} prettyText={prettyJson(shown.request_body)} />}
          <DownloadCapture metadata={shown.request_payload} text={shown.request_body} filename={`request-${shown.id}.bin`} />
          <div className="log-inspector-section"><b>Request headers</b>{requestHeaders ? <CodeBlock key={`reqh-${shown.id}`} text={requestHeaders} /> : <span className="text-fg-3">No request headers captured.</span>}</div>
        </div>}

        {tab === 'response' && <div className="log-inspector-content">
          {responseNotice && <div className={`capture-notice ${shown.response_payload?.capture_status}`}>{responseNotice}</div>}
          {shown.response_body ? <CodeBlock key={`res-${shown.id}`} text={shown.response_body} prettyText={prettyJson(shown.response_body)} /> : <div className="text-fg-3 font-sans text-[12px]">{shown.response_payload?.capture_status === 'empty' ? 'The captured response body is empty.' : shown.response_payload?.capture_status === 'not_captured' ? 'No response body was captured.' : 'No response body is available.'}</div>}
          <DownloadCapture metadata={shown.response_payload} text={shown.response_body} filename={`response-${shown.id}.bin`} />
          <div className="log-inspector-section"><b>Response headers</b>{responseHeaders ? <CodeBlock key={`resh-${shown.id}`} text={responseHeaders} /> : <span className="text-fg-3">No response headers captured.</span>}</div>
        </div>}
      </div>
      </>}
    </aside>
  )
}
