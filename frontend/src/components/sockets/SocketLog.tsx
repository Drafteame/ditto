import { useEffect, useMemo, useState } from 'react'
import { clearLog, openLogEntry } from '../../actions'
import { useLogStore } from '../../stores/useLogStore'
import { formatLocalTimestamp } from '../../time'
import type { LogEvent } from '../../types'
import { parseDispatchLogBody } from '../../payload'
import { useVirtualList } from '../../hooks/useVirtualList'
import { Braces, Trash } from '../icons'

type FilterKey = 'channel' | 'client' | 'direction' | 'source' | 'type'
const FILTER_KEYS: FilterKey[] = ['channel', 'client', 'direction', 'source', 'type']

function filterValues(entry: LogEvent): Record<FilterKey, string | undefined> {
  return {
    channel: entry.channel || entry.path,
    client: entry.client_id,
    direction: entry.direction || entry.burst_direction,
    source: entry.source || entry.burst_source,
    type: entry.type_name,
  }
}

function hasError(entry: LogEvent) {
  return !!entry.error || !!entry.decode_error || !!entry.errors || !!entry.dropped ||
    entry.delivery_state === 'write_error' || entry.delivery_state === 'dropped'
}

/** The socket events from the shared log, oldest first like the request log, filterable and virtualised. */
export function SocketLog() {
  const entries = useLogStore(state => state.logEntries)
  const selectedLogId = useLogStore(state => state.selectedLogId)
  const onSelectLog = openLogEntry
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState<Record<FilterKey, string> & { errors: boolean }>({ channel: '', client: '', direction: '', source: '', type: '', errors: false })
  const [autoScroll, setAutoScroll] = useState(true)

  // One pass over the log for both the rows and the filter choices.
  const { socketEntries, options, latestId } = useMemo(() => {
    const sets = Object.fromEntries(FILTER_KEYS.map(key => [key, new Set<string>()])) as Record<FilterKey, Set<string>>
    const rows: LogEvent[] = []
    const query = search.toLowerCase().trim()
    let latest: string | undefined
    for (const entry of entries) {
      if (entry.type !== 'SOCKET') continue
      latest = entry.id
      const values = filterValues(entry)
      let keep = !filters.errors || hasError(entry)
      for (const key of FILTER_KEYS) {
        const value = values[key]
        if (value) sets[key].add(value)
        if (filters[key] && value !== filters[key]) keep = false
      }
      if (keep && query) {
        keep = `${entry.method} ${entry.path} ${entry.channel ?? ''} ${entry.type_name ?? ''} ${entry.alias ?? ''}`.toLowerCase().includes(query)
      }
      if (keep) rows.push(entry)
    }
    const sorted = Object.fromEntries(FILTER_KEYS.map(key => [key, [...sets[key]].sort()])) as Record<FilterKey, string[]>
    return { socketEntries: rows, options: sorted, latestId: latest }
  }, [entries, filters, search])

  const { ref: listRef, range: eventRange, viewportHeight, onScroll, scrollToTop, scrollToBottom } = useVirtualList({ count: socketEntries.length, rowHeight: 36 })

  // Follow new events while scrolled to the bottom, as the request log does;
  // also once the tab becomes visible again.
  useEffect(() => {
    if (autoScroll) scrollToBottom()
  }, [latestId, viewportHeight, autoScroll, scrollToBottom])

  // A new filter shows its results from the top.
  function updateFilters(patch: Partial<typeof filters>) {
    setFilters(current => ({ ...current, ...patch }))
    scrollToTop()
  }

  function jumpToLatest() {
    scrollToBottom()
    setAutoScroll(true)
  }

  return (
    <section className="socket-events">
      <div className="panel-label flex items-center justify-between gap-2">
        <span>Live socket log</span>
        <input
          type="text"
          value={search}
          onChange={event => { setSearch(event.target.value); scrollToTop() }}
          placeholder="Filter by channel, method, type…"
          className="filter-input socket-log-search"
          aria-label="Filter socket events"
        />
        <button type="button" className="btn ghost" onClick={() => clearLog('socket')} data-tip="Clear the socket log (⌘L)" data-tip-side="left">
          <Trash /> Clear
        </button>
      </div>
      <div className="socket-log-filters">
        {FILTER_KEYS.map(key => <label key={key}>
          <span>{key === 'type' ? 'type name' : key}</span>
          <select className="select" value={filters[key]} onChange={event => updateFilters({ [key]: event.target.value })}>
            <option value="">All</option>{options[key].map(value => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>)}
        <label className="socket-error-filter"><input type="checkbox" checked={filters.errors} onChange={event => updateFilters({ errors: event.target.checked })} /> Errors only</label>
      </div>
      {!autoScroll && socketEntries.length > 0 && (
        <button type="button" onClick={jumpToLatest} className="jump-btn">
          Jump to latest
        </button>
      )}
      {socketEntries.length === 0 ? (
        <div className="socket-empty compact">{latestId ? 'No socket events match the current filters.' : 'Socket events will stream here as apps connect and events are sent.'}</div>
      ) : (
        <div
          ref={listRef}
          className="socket-event-list"
          onScroll={event => {
            const el = event.currentTarget
            setAutoScroll(el.scrollHeight - el.scrollTop - el.clientHeight < 50)
            onScroll(event)
          }}
        >
          <div aria-hidden="true" style={{ height: eventRange.top }} />
          {socketEntries.slice(eventRange.start, eventRange.end).map(entry => <SocketEventRow key={entry.id} entry={entry} selected={selectedLogId === entry.id} onSelect={() => onSelectLog(entry.id)} />)}
          <div aria-hidden="true" style={{ height: eventRange.bottom }} />
        </div>
      )}
    </section>
  )
}

function SocketEventRow({ entry, selected, onSelect }: { entry: LogEvent; selected: boolean; onSelect: () => void }) {
  const parsed = entry.method === 'DISPATCH' ? parseDispatchLogBody(entry.response_body) : null
  const hasPayload = parsed?.payload !== undefined
  const label = parsed?.alias || parsed?.type_name || entry.alias || entry.type_name || (hasPayload ? 'JSON' : '')
  const queued = parsed?.queued ?? entry.queued ?? (entry.method.startsWith('DISPATCH') ? 0 : undefined)
  const hasDispatchSummary = entry.method.startsWith('DISPATCH')
  const dropped = entry.dropped ?? parsed?.dropped ?? 0
  const errors = entry.errors ?? parsed?.errors ?? 0
  return (
    <div role="button" tabIndex={0} aria-pressed={selected} onClick={onSelect} onKeyDown={event => {
      if (event.target !== event.currentTarget) return
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect() }
    }} className={`${entry.method === 'DISPATCH_BURST' ? 'socket-event-row burst' : 'socket-event-row'}${selected ? ' selected' : ''}`}>
      <span className="time" title={entry.timestamp}>{formatLocalTimestamp(entry.timestamp)}</span>
      <span className="method">{entry.method}</span>
      <span className="path" title={entry.path}>{entry.path}</span>
      <span className="status">{entry.status || '-'}</span>
      {entry.method.endsWith('_BURST') ? <BurstBadge count={entry.burst_count} windowMs={entry.burst_window_ms} /> : parsed || hasDispatchSummary ? (
        <div className="payload dispatch-payload">
          <span className="dispatch-counts" title={entry.response_body}>
            {`${queued ?? 0} queued${dropped || errors ? ` | ${dropped} dropped | ${errors} errors` : ''}`}
          </span>
          {label && <span className="payload-chip">{label}</span>}
          {parsed?.truncated && <span className="truncate-badge">truncated</span>}
          {(parsed?.decode_error || entry.decode_error) && (
            <span className="decode-badge" title={parsed?.decode_error || entry.decode_error}>decode</span>
          )}
          {hasPayload && <span className="payload-chip">payload available in inspector</span>}
        </div>
      ) : entry.response_body ? (
        <span className="payload" title={entry.response_body}>
          <Braces size={13} /> {entry.response_body}
        </span>
      ) : null}
      <span className="socket-event-context" title={[entry.direction || entry.burst_direction, entry.source || entry.burst_source, entry.adapter, entry.delivery_state].filter(Boolean).join(' · ')}>
        {[entry.direction || entry.burst_direction, entry.source || entry.burst_source, entry.adapter, entry.delivery_state].filter(Boolean).join(' · ')}
      </span>
    </div>
  )
}

function BurstBadge({ count, windowMs }: { count?: number; windowMs?: number }) {
  return <span className="burst-badge">{count ?? 0} events grouped in {windowMs ?? 0} ms · open to see them</span>
}
