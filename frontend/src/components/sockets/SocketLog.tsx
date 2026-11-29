import { useMemo, useState } from 'react'
import { clearLog, openLogEntry } from '../../actions'
import { useLogStore } from '../../stores/useLogStore'
import { formatLocalTimestamp } from '../../time'
import type { LogEvent } from '../../types'
import { parseDispatchLogBody } from '../../payload'
import { useVirtualList } from '../../hooks/useVirtualList'
import { Braces, Trash } from '../icons'

/** The socket events from the shared log, filterable and virtualised. */
export function SocketLog() {
  const entries = useLogStore(state => state.logEntries)
  const selectedLogId = useLogStore(state => state.selectedLogId)
  const onSelectLog = openLogEntry
  const [filters, setFilters] = useState({ channel: '', client: '', direction: '', source: '', type: '', errors: false })

  const socketEntries = useMemo(() => {
    const filtered = entries.filter(entry => entry.type === 'SOCKET').filter(entry =>
      (!filters.channel || entry.channel === filters.channel || entry.path === filters.channel) &&
      (!filters.client || entry.client_id === filters.client) &&
      (!filters.direction || entry.direction === filters.direction || entry.burst_direction === filters.direction) &&
      (!filters.source || entry.source === filters.source || entry.burst_source === filters.source) &&
      (!filters.type || entry.type_name === filters.type) &&
      (!filters.errors || !!entry.error || !!entry.decode_error || !!entry.errors || !!entry.dropped || entry.delivery_state === 'write_error' || entry.delivery_state === 'dropped'),
    )
    return filtered.reverse()
  }, [entries, filters])
  const { ref: listRef, range: eventRange, onScroll, scrollToTop } = useVirtualList({ count: socketEntries.length, rowHeight: 36 })

  // A new filter shows its results from the top.
  function updateFilters(patch: Partial<typeof filters>) {
    setFilters(current => ({ ...current, ...patch }))
    scrollToTop()
  }
  const socketFilterOptions = useMemo(() => ({
    channel: [...new Set(entries.filter(entry => entry.type === 'SOCKET').map(entry => entry.channel || entry.path).filter(Boolean))].sort(),
    client: [...new Set(entries.filter(entry => entry.type === 'SOCKET').map(entry => entry.client_id).filter((value): value is string => !!value))].sort(),
    direction: [...new Set(entries.filter(entry => entry.type === 'SOCKET').map(entry => entry.direction || entry.burst_direction).filter((value): value is string => !!value))].sort(),
    source: [...new Set(entries.filter(entry => entry.type === 'SOCKET').map(entry => entry.source || entry.burst_source).filter((value): value is string => !!value))].sort(),
    type: [...new Set(entries.filter(entry => entry.type === 'SOCKET').map(entry => entry.type_name).filter((value): value is string => !!value))].sort(),
  }), [entries])

  return (
    <section className="socket-events">
      <div className="panel-label flex items-center justify-between">
        <span>Live socket log</span>
        <button type="button" className="btn ghost" onClick={() => clearLog('socket')} data-tip="Clear the socket log (⌘L)" data-tip-side="left">
          <Trash /> Clear
        </button>
      </div>
      <div className="socket-log-filters">
        {(['channel', 'client', 'direction', 'source', 'type'] as const).map(key => <label key={key}>
          <span>{key === 'type' ? 'type name' : key}</span>
          <select className="select" value={filters[key]} onChange={event => updateFilters({ [key]: event.target.value })}>
            <option value="">All</option>{socketFilterOptions[key].map(value => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>)}
        <label className="socket-error-filter"><input type="checkbox" checked={filters.errors} onChange={event => updateFilters({ errors: event.target.checked })} /> Errors only</label>
      </div>
      {socketEntries.length === 0 ? (
        <div className="socket-empty compact">Socket events will stream here through the existing SSE log.</div>
      ) : (
        <div ref={listRef} className="socket-event-list" onScroll={onScroll}>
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
  return <span className="burst-badge">{count ?? 0} retained log events / {windowMs ?? 0}ms</span>
}
