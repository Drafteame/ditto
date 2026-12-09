import { memo, useState, useEffect, useCallback, useMemo } from 'react'
import type { LogEvent } from '../types'
import { statusClass } from '../status'
import { Bookmark, Clock, Edit, Plus, Trash } from './icons'
import { formatLocalTimestamp } from '../time'
import { useVirtualList } from '../hooks/useVirtualList'
import { clearLog, createMockForRequest, editMock, openLogEntry, saveLogEntryAsMock } from '../actions'
import { isHttpEvent } from '../logStream'
import { useAppUiStore } from '../stores/useAppUiStore'
import { findMockSavedFrom } from '../mockDraft'
import { useLogStore } from '../stores/useLogStore'
import { useMockStore } from '../stores/useMockStore'

export const LOG_SEARCH_INPUT_ID = 'log-search-input'


type FilterType = 'ALL' | 'MOCK' | 'PROXY' | 'MISS'

const FILTERS: FilterType[] = ['ALL', 'MOCK', 'PROXY', 'MISS']

/** The HTTP area's request log: MOCK, PROXY and MISS requests. Socket events live in Realtime. */
export const LogPanel = memo(function LogPanel() {
  const allEntries = useLogStore(state => state.logEntries)
  const entries = useMemo(() => allEntries.filter(isHttpEvent), [allEntries])
  const selectedId = useLogStore(state => state.selectedLogId)
  const serverInfo = useMockStore(state => state.serverInfo)
  const mocks = useMockStore(state => state.mocks)
  const onSelect = openLogEntry
  const onSaveAsMock = saveLogEntryAsMock
  const [search, setSearch] = useState('')
  const [activeFilter, setActiveFilter] = useState<FilterType>('ALL')
  const [autoScroll, setAutoScroll] = useState(true)

  const counts = useMemo(() => {
    const c = { ALL: entries.length, MOCK: 0, PROXY: 0, MISS: 0 } as Record<FilterType, number>
    entries.forEach(e => {
      c[e.type as FilterType] = (c[e.type as FilterType] || 0) + 1
    })
    return c
  }, [entries])

  // Memoised: the list re-renders on every scroll event, and entries can
  // hold 5000 rows.
  const filteredEntries = useMemo(() => {
    const searchLower = search.toLowerCase().trim()
    return entries.filter(entry => {
      if (activeFilter !== 'ALL' && entry.type !== activeFilter) return false
      if (!searchLower) return true
      return `${entry.method} ${entry.path} ${entry.type} ${entry.status}`
        .toLowerCase()
        .includes(searchLower)
    })
  }, [entries, activeFilter, search])
  const latestEntry = entries[entries.length - 1]
  // The header row (36px) sits inside the scroll container.
  const { ref: listRef, range, viewportHeight, onScroll, scrollToTop, scrollToBottom } = useVirtualList({ count: filteredEntries.length, rowHeight: 36, headerHeight: 36 })

  // Scrolled away from the bottom: offer to jump back instead of following.
  const showJump = !autoScroll && entries.length > 0

  useEffect(() => {
    if (autoScroll) scrollToBottom()
  }, [latestEntry?.cursor, latestEntry?.id, autoScroll, entries.length, scrollToBottom])

  // The tab is hidden with display: none while another tab is shown, so
  // entries that arrive meanwhile cannot be scrolled to. Follow the latest
  // entry again once the list is visible (or resized).
  useEffect(() => {
    if (autoScroll) scrollToBottom()
  }, [viewportHeight, autoScroll, scrollToBottom])

  const handleScroll = useCallback((el: HTMLDivElement) => {
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 50
    setAutoScroll(atBottom)
  }, [])

  const jumpToLatest = useCallback(() => {
    scrollToBottom()
    setAutoScroll(true)
  }, [scrollToBottom])

  const handleRowClick = useCallback(
    (id: string) => {
      onSelect(selectedId === id ? null : id)
    },
    [onSelect, selectedId],
  )

  const isEmpty = entries.length === 0

  return (
    <section className="flex-1 flex flex-col min-w-0 bg-bg-0 relative overflow-hidden">
      <div className="log-head">
        <span className="log-title">Request log</span>
        <div className="relative flex-1 max-w-[360px]">
          <input
            id={LOG_SEARCH_INPUT_ID}
            type="text"
            value={search}
            onChange={e => { setSearch(e.target.value); scrollToTop() }}
            placeholder="Filter by path, method…  (⌘K)"
            className="filter-input w-full"
            title="Filter requests (⌘K)"
          />
          {search && (
            <button
              type="button"
              onClick={() => { setSearch(''); scrollToTop() }}
              className="absolute right-2 top-1/2 -translate-y-1/2 bg-transparent border-0 text-fg-3 text-sm cursor-pointer px-1 leading-none hover:text-fg-0"
              aria-label="Clear search"
            >
              ×
            </button>
          )}
        </div>
        <div className="seg seg-type">
          {FILTERS.map(t => (
            <button
              key={t}
              type="button"
              className={`${activeFilter === t ? 'active' : ''} t-${t}`}
              onClick={() => { setActiveFilter(t); scrollToTop() }}
            >
              {t}
              <span className="c">{counts[t] || 0}</span>
            </button>
          ))}
        </div>
        <div className="flex-1" />
        <button
          type="button"
          onClick={() => clearLog('http')}
          className="btn ghost"
          data-tip="Clear the request log (⌘L)"
          data-tip-side="left"
          disabled={isEmpty}
        >
          <Trash />
          <span className="max-md:hidden">Clear</span>
        </button>
      </div>

      {showJump && (
        <button type="button" onClick={jumpToLatest} className="jump-btn">
          New requests below
        </button>
      )}

      {isEmpty ? (
        <GettingStarted hasTarget={!!serverInfo?.target} hasMocks={mocks.length > 0} />
      ) : (
        <div ref={listRef} onScroll={event => { handleScroll(event.currentTarget); onScroll(event) }} className="log-table">
          <div className="log-row-head">
            <span>Time</span>
            <span>Type</span>
            <span>Method</span>
            <span>Path</span>
            <span className="text-right">Status</span>
            <span className="text-right">Duration</span>
            <span />
          </div>
          <div aria-hidden="true" style={{ height: range.top }} />
          {filteredEntries.slice(range.start, range.end).map(entry => (
            <LogRow
              key={entry.id}
              entry={entry}
              selected={selectedId === entry.id}
              onClick={() => handleRowClick(entry.id)}
              onSave={() => onSaveAsMock(entry)}
              savedMockId={entry.type === 'PROXY' || entry.type === 'MISS' ? findMockSavedFrom(mocks, entry.method, entry.path)?.source : undefined}
            />
          ))}
          <div aria-hidden="true" style={{ height: range.bottom }} />
          {filteredEntries.length === 0 && (
            <div className="px-4 py-6 text-center text-[12px] text-fg-3 font-sans">
              No requests match the current filters.
            </div>
          )}
        </div>
      )}
    </section>
  )
})

/** What to do before the first request arrives, in order. */
function GettingStarted({ hasTarget, hasMocks }: { hasTarget: boolean; hasMocks: boolean }) {
  const setConnectOpen = useAppUiStore(state => state.setConnectOpen)
  return (
    <div className="empty">
      <div className="glyph">
        <Clock />
      </div>
      <h3>Waiting for requests…</h3>
      <ol className="getting-started">
        <li>
          <b>Point your app at Ditto.</b> Use the{' '}
          <button type="button" className="link" onClick={() => setConnectOpen(true)}>Connect</button>{' '}
          URL for your emulator, simulator or device as the API base URL.
        </li>
        <li className={hasTarget ? 'done' : ''}>
          <b>Set the Target URL</b> in the sidebar to your real backend, so requests without a mock still work.
        </li>
        <li className={hasMocks ? 'done' : ''}>
          <b>Add mocks</b> with <i>+ New</i>, or save a real response from this log once it arrives.
        </li>
      </ol>
    </div>
  )
}

function StatusCell({ status }: { status: number }) {
  return <span className={`st ${statusClass(status)}`}>{status || '-'}</span>
}

function LogRow({
  entry,
  selected,
  onClick,
  onSave,
  savedMockId,
}: {
  entry: LogEvent
  selected: boolean
  onClick: () => void
  onSave: () => void
  /** A PROXY or MISS request's mock that Save or Mock would duplicate; Edit replaces them. */
  savedMockId?: string
}) {
  const methodUpper = entry.method.toUpperCase()
  const isProxy = entry.type === 'PROXY'
  const editId = entry.type === 'MOCK' ? entry.mock_id : savedMockId

  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onClick={onClick}
      onKeyDown={event => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onClick() }
      }}
      className={`log-row ${selected ? 'selected' : ''}`}
    >
      <span className="t" title={entry.timestamp}>{formatLocalTimestamp(entry.timestamp)}</span>
      <span>
        <span className={`tag-type ${entry.type}`}>{entry.type}</span>
      </span>
      <span>
        <span className={`method ${methodUpper}`}>{methodUpper}</span>
      </span>
      <span className="p" title={entry.path}>
        {entry.path}
      </span>
      <StatusCell status={entry.status} />
      <span className="dur">{entry.duration_ms}ms</span>
      <span className="flex justify-end">
        {editId && (
          <button
            type="button"
            onClick={e => {
              e.stopPropagation()
              editMock(editId)
            }}
            className="btn ghost"
            style={{ height: 22, padding: '0 8px', fontSize: 11 }}
            title={entry.type === 'MOCK' ? 'Open the mock that served this request' : 'A mock for this request already exists; open it'}
          >
            <Edit /> Edit
          </button>
        )}
        {entry.type === 'MISS' && !savedMockId && (
          <button
            type="button"
            onClick={e => {
              e.stopPropagation()
              createMockForRequest(entry)
            }}
            className="btn ghost"
            style={{ height: 22, padding: '0 8px', fontSize: 11 }}
            title="Create a mock for this request"
          >
            <Plus /> Mock
          </button>
        )}
        {isProxy && !savedMockId && (
          <button
            type="button"
            onClick={e => {
              e.stopPropagation()
              onSave()
            }}
            className="btn ghost"
            style={{ height: 22, padding: '0 8px', fontSize: 11 }}
            title="Save as mock"
          >
            <Bookmark /> Save
          </button>
        )}
      </span>
    </div>
  )
}
