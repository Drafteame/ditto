import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, DragEvent } from 'react'
import type {
  EventTemplate,
  EventTemplateDispatchResult,
  LogEntry,
  SchemaPack,
  SchemaTypeDescriptor,
  ServerInfo,
  SocketClient,
} from '../types'
import { parseDispatchLogBody } from '../types'
import * as api from '../api'
import { Braces, Download, Radio, Refresh, Send, X } from './icons'
import { detectTemplateVariablesInValue, isBuiltinVariable } from '../templateVars'
import { useSocketStore, buildAdapterOptions } from '../stores/useSocketStore'
import { useChannelModeStore } from '../stores/useChannelModeStore'
import type { ChannelMode } from '../types'
import { formatLocalTimestamp } from '../time'
import { virtualRange } from '../virtual'
import { useConfirm } from './ConfirmDialog'

interface SocketPanelProps {
  clients: SocketClient[]
  entries: LogEntry[]
  serverInfo: ServerInfo | null
  selectedLogId: string | null
  onSelectLog: (id: string | null) => void
  schemaPacks: SchemaPack[]
  schemaTypes: SchemaTypeDescriptor[]
  schemasLoading: boolean
  schemasError: string
  templates: EventTemplate[]
  templatesLoading: boolean
  templatesError: string
  loading: boolean
  error: string
  onRefresh: () => void
  onRefreshSchemas: () => void
  onRefreshTemplates: () => void
  onUploadSchemaPack: (file: File) => Promise<void>
  onDeleteSchemaPack: (id: string) => Promise<void>
  onDispatchTemplate: (id: string, variables: Record<string, string>) => Promise<EventTemplateDispatchResult>
  showToast: (message: string, kind?: 'warn') => void
}

const DEFAULT_PAYLOAD = `{
  "type": "example.event",
  "message": "Hello from Ditto"
}`

export function SocketPanel({
  clients,
  entries,
  serverInfo,
  selectedLogId,
  onSelectLog,
  schemaPacks,
  schemaTypes,
  schemasLoading,
  schemasError,
  templates,
  templatesLoading,
  templatesError,
  loading,
  error,
  onRefresh,
  onRefreshSchemas,
  onRefreshTemplates,
  onUploadSchemaPack,
  onDeleteSchemaPack,
  onDispatchTemplate,
  showToast,
}: SocketPanelProps) {
  const channels = useMemo(() => {
    const set = new Set<string>()
    clients.forEach(client => client.subscriptions.forEach(channel => set.add(channel)))
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [clients])

  const adapterProfiles = useSocketStore(state => state.adapterProfiles)
  const channelModes = useChannelModeStore(state => state.modes)
  const setChannelMode = useChannelModeStore(state => state.setMode)
  const liveTarget = useChannelModeStore(state => state.liveTarget || serverInfo?.live_target || '')
  const adapterOptions = useMemo(() => buildAdapterOptions(adapterProfiles), [adapterProfiles])

  const [channel, setChannel] = useState('')
  const [adapter, setAdapter] = useState<string>('')
  const [typeName, setTypeName] = useState('')
  const [payload, setPayload] = useState(DEFAULT_PAYLOAD)
  const [dispatching, setDispatching] = useState(false)
  const [jsonError, setJsonError] = useState('')
  const [schemaModalOpen, setSchemaModalOpen] = useState(false)
  const [selectedTemplateId, setSelectedTemplateId] = useState('')
  const [templateVars, setTemplateVars] = useState<Record<string, string>>({})
  const [templateDispatching, setTemplateDispatching] = useState(false)
  const [lastResolvedTemplatePayload, setLastResolvedTemplatePayload] = useState('')
  const [filters, setFilters] = useState({ channel: '', client: '', direction: '', source: '', type: '', errors: false })
  const [eventScroll, setEventScroll] = useState({ top: 0, height: 300 })
  const socketListRef = useRef<HTMLDivElement>(null)

  const selectedType = useMemo(
    () => schemaTypes.find(type => type.full_name === typeName) ?? null,
    [schemaTypes, typeName],
  )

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
  const eventRange = virtualRange(eventScroll.top, eventScroll.height, 36, socketEntries.length)
  const hasSocketEntries = socketEntries.length > 0

  // The list element only exists once there are entries, so measure again
  // when it appears; otherwise a list that starts empty keeps the default
  // height and renders blank rows until the first scroll.
  useEffect(() => {
    const el = socketListRef.current
    if (!el) return
    const measure = () => setEventScroll({ top: el.scrollTop, height: el.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasSocketEntries])

  useEffect(() => {
    if (socketListRef.current) socketListRef.current.scrollTop = 0
    setEventScroll(current => ({ ...current, top: 0 }))
  }, [filters])
  const socketFilterOptions = useMemo(() => ({
    channel: [...new Set(entries.filter(entry => entry.type === 'SOCKET').map(entry => entry.channel || entry.path).filter(Boolean))].sort(),
    client: [...new Set(entries.filter(entry => entry.type === 'SOCKET').map(entry => entry.client_id).filter((value): value is string => !!value))].sort(),
    direction: [...new Set(entries.filter(entry => entry.type === 'SOCKET').map(entry => entry.direction || entry.burst_direction).filter((value): value is string => !!value))].sort(),
    source: [...new Set(entries.filter(entry => entry.type === 'SOCKET').map(entry => entry.source || entry.burst_source).filter((value): value is string => !!value))].sort(),
    type: [...new Set(entries.filter(entry => entry.type === 'SOCKET').map(entry => entry.type_name).filter((value): value is string => !!value))].sort(),
  }), [entries])
  const selectedTemplate = useMemo(
    () => templates.find(template => template.id === selectedTemplateId) ?? null,
    [templates, selectedTemplateId],
  )
  const selectedTemplateVars = useMemo(() => {
    if (!selectedTemplate) return []
    const names = new Set<string>()
    selectedTemplate.variables?.forEach(variable => {
      if (variable.name && !isBuiltinVariable(variable.name)) names.add(variable.name)
    })
    detectTemplateVariablesInValue(selectedTemplate.payload).forEach(name => {
      if (!isBuiltinVariable(name)) names.add(name)
    })
    return [...names].sort((a, b) => a.localeCompare(b))
  }, [selectedTemplate])
  const scheme = serverInfo?.https ? 'wss' : 'ws'
  const wsUrl = serverInfo ? `${scheme}://localhost:${serverInfo.port}` : ''
  const visibleChannels = useMemo(() => {
    const set = new Set([...channels, ...Object.keys(channelModes)])
    if (channel.trim()) set.add(channel.trim())
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [channel, channels, channelModes])

  async function handleDispatch() {
    const selectedChannel = channel.trim()
    if (!selectedChannel) {
      setJsonError('Channel is required')
      return
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(payload)
    } catch (err) {
      setJsonError(`Invalid JSON: ${(err as Error).message}`)
      return
    }

    setJsonError('')
    setDispatching(true)
    try {
      const result = await api.dispatchSocketEvent({
        channel: selectedChannel,
        payload: parsed,
        adapter,
        type_name: typeName || undefined,
      })
      const dropped = result.dropped?.length ?? 0
      const errors = result.errors?.length ?? 0
      const suffix = dropped || errors ? `, ${dropped} dropped, ${errors} errors` : ''
      const detail = result.errors?.[0] ? `: ${result.errors[0]}` : result.dropped?.[0] ? `: dropped ${result.dropped[0]}` : ''
      showToast(`Queued for ${result.delivered} client${result.delivered === 1 ? '' : 's'}${suffix}${detail}`)
    } catch (err) {
      showToast(`Dispatch failed: ${(err as Error).message}`, 'warn')
    } finally {
      setDispatching(false)
    }
  }

  function handleTypeChange(nextTypeName: string) {
    setTypeName(nextTypeName)
    const nextType = schemaTypes.find(type => type.full_name === nextTypeName)
    if (nextType?.example_json) {
      setPayload(JSON.stringify(nextType.example_json, null, 2))
      setJsonError('')
    }
  }

  function selectTemplate(template: EventTemplate) {
    setSelectedTemplateId(template.id)
    setLastResolvedTemplatePayload('')
    setTemplateVars(current => {
      const next: Record<string, string> = {}
      template.variables?.forEach(variable => {
        if (!isBuiltinVariable(variable.name)) {
          next[variable.name] = current[variable.name] ?? variable.default ?? ''
        }
      })
      detectTemplateVariablesInValue(template.payload).forEach(name => {
        if (!isBuiltinVariable(name) && next[name] === undefined) {
          next[name] = current[name] ?? ''
        }
      })
      return next
    })
  }

  async function handleTemplateDispatch() {
    if (!selectedTemplate) return
    setTemplateDispatching(true)
    try {
      const vars: Record<string, string> = {}
      selectedTemplateVars.forEach(name => {
        const value = templateVars[name] ?? ''
        if (value !== '') vars[name] = value
      })
      const result = await onDispatchTemplate(selectedTemplate.id, vars)
      setLastResolvedTemplatePayload(JSON.stringify(result.resolved_payload, null, 2))
      const dropped = result.dropped?.length ?? 0
      const errors = result.errors?.length ?? 0
      const suffix = dropped || errors ? `, ${dropped} dropped, ${errors} errors` : ''
      showToast(`Template queued for ${result.delivered} client${result.delivered === 1 ? '' : 's'}${suffix}`)
    } catch (err) {
      showToast(`Template dispatch failed: ${(err as Error).message}`, 'warn')
    } finally {
      setTemplateDispatching(false)
    }
  }

  function insertField(fieldName: string) {
    setPayload(current => {
      try {
        const parsed = JSON.parse(current || '{}')
        if (parsed === null || Array.isArray(parsed) || typeof parsed !== 'object') {
          setJsonError('Payload must be a JSON object to insert a field')
          return current
        }
        return JSON.stringify({ ...parsed, [fieldName]: null }, null, 2)
      } catch (err) {
        setJsonError(`Invalid JSON: ${(err as Error).message}`)
        return current
      }
    })
  }

  return (
    <section className="socket-panel">
      <div className="socket-head">
        <div className="socket-title">
          <Radio />
          <span>Sockets</span>
          <span className="socket-count">{clients.length}</span>
        </div>
        <div className="socket-url" title={wsUrl}>
          {wsUrl || 'Waiting for server info'}
        </div>
        <button type="button" className="btn ghost" onClick={onRefresh} disabled={loading}>
          <Refresh /> Refresh
        </button>
        <button type="button" className="btn ghost" onClick={() => setSchemaModalOpen(true)}>
          <Braces /> Schemas
        </button>
      </div>

      <div className="socket-body">
        {error && <div className="socket-error socket-error-banner">{error}</div>}
        <div className="socket-grid">
        <section className="socket-modes">
          <div className="panel-label">Channel modes</div>
          {visibleChannels.length === 0 ? (
            <div className="socket-empty compact">Subscribe or type a channel to configure its mode.</div>
          ) : (
            <div className="channel-mode-list">
              {visibleChannels.map(item => {
                const current = channelModes[item]?.mode ?? 'mixed'
                return (
                  <div className="channel-mode-row" key={item}>
                    <span title={item}>{item}</span>
                    <select
                      className="select"
                      value={current}
                      title={!liveTarget ? 'Set a Live Target (WS upstream) in the sidebar first' : ''}
                      onChange={async e => {
                        const next = e.target.value as ChannelMode
                        try {
                          await setChannelMode(item, next, channelModes[item]?.rate_cap_hz ?? 0)
                        } catch (err) {
                          showToast(`Mode update failed: ${(err as Error).message}`, 'warn')
                        }
                      }}
                    >
                      <option value="mock">Mock</option>
                      <option value="live" disabled={!liveTarget}>Live</option>
                      <option value="record">Record</option>
                      <option value="mixed" disabled={!liveTarget}>Mixed</option>
                    </select>
                    <ChannelRateCapInput
                      value={channelModes[item]?.rate_cap_hz ?? 0}
                      onCommit={async rate => {
                        await setChannelMode(item, current, rate)
                      }}
                      showToast={showToast}
                    />
                  </div>
                )
              })}
            </div>
          )}
        </section>

        <section className="socket-dispatcher">
          <div className="panel-label">Manual dispatch</div>
          <div className="socket-form-row">
            <label>
              <span>Channel</span>
              <input
                className="input"
                list="socket-channels"
                value={channel}
                onChange={e => setChannel(e.target.value)}
                placeholder="/events/example"
              />
              <datalist id="socket-channels">
                {visibleChannels.map(item => <option key={item} value={item} />)}
              </datalist>
            </label>
            <label>
              <span>Adapter</span>
              <select className="select" value={adapter} onChange={e => setAdapter(e.target.value)}>
                <option value="">Client default</option>
                {adapterOptions.map(option => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="socket-type-label">
            <span>Payload type</span>
            <select className="select" value={typeName} onChange={e => handleTypeChange(e.target.value)}>
              <option value="">Raw JSON</option>
              {schemaTypes.map(type => (
                <option key={type.full_name} value={type.full_name}>
                  {type.full_name}
                </option>
              ))}
            </select>
          </label>
          {selectedType && (
            <div className="schema-field-strip">
              {selectedType.fields.map(field => (
                <button
                  key={field.json_name}
                  type="button"
                  title={`${field.type}${field.repeated ? ' repeated' : ''}${field.map ? ' map' : ''}`}
                  onClick={() => insertField(field.json_name)}
                >
                  {field.json_name}
                </button>
              ))}
            </div>
          )}
          <label className="socket-json-label">
            <span>{selectedType ? 'Payload JSON -> Protobuf' : 'Payload JSON'}</span>
            <textarea
              className="socket-json"
              value={payload}
              spellCheck={false}
              onChange={e => setPayload(e.target.value)}
            />
          </label>
          {jsonError && <div className="socket-error">{jsonError}</div>}
          <div className="socket-actions">
            <button
              type="button"
              className="btn primary"
              onClick={handleDispatch}
              disabled={dispatching}
            >
              <Send /> Dispatch
            </button>
          </div>
        </section>

        <section className="socket-templates">
          <div className="socket-templates-head">
            <div className="panel-label">Templates</div>
            <button type="button" className="btn icon ghost" onClick={onRefreshTemplates} disabled={templatesLoading} aria-label="Refresh templates">
              <Refresh size={14} />
            </button>
          </div>
          {templatesError && <div className="socket-error">{templatesError}</div>}
          {templates.length === 0 ? (
            <div className="socket-empty compact">Saved templates will appear here.</div>
          ) : (
            <div className="quick-template-list">
              {templates.map(template => (
                <button
                  key={template.id}
                  type="button"
                  className={selectedTemplateId === template.id ? 'quick-template active' : 'quick-template'}
                  onClick={() => selectTemplate(template)}
                >
                  <span>{template.name}</span>
                  <small title={template.channel}>{template.channel}</small>
                </button>
              ))}
            </div>
          )}
          {selectedTemplate && (
            <div className="quick-template-form">
              <div className="quick-template-title">{selectedTemplate.name}</div>
              <div className="template-detected" title={selectedTemplate.channel}>
                {selectedTemplate.channel} / {selectedTemplate.adapter || 'client default'}
              </div>
              {selectedTemplateVars.length === 0 ? (
                <div className="template-detected">Only built-ins or no variables.</div>
              ) : (
                selectedTemplateVars.map(name => (
                  <label key={name}>
                    <span>{name}</span>
                    <input
                      className="input"
                      value={templateVars[name] ?? ''}
                      onChange={e => setTemplateVars(current => ({ ...current, [name]: e.target.value }))}
                    />
                  </label>
                ))
              )}
              <button type="button" className="btn primary" onClick={handleTemplateDispatch} disabled={templateDispatching}>
                <Send /> Dispatch
              </button>
              {lastResolvedTemplatePayload && (
                <pre className="template-resolved-preview">{lastResolvedTemplatePayload}</pre>
              )}
            </div>
          )}
        </section>
        </div>

        <section className="socket-events">
          <div className="panel-label">Live socket log</div>
          <div className="socket-log-filters">
            {(['channel', 'client', 'direction', 'source', 'type'] as const).map(key => <label key={key}>
              <span>{key === 'type' ? 'type name' : key}</span>
              <select className="select" value={filters[key]} onChange={event => setFilters(current => ({ ...current, [key]: event.target.value }))}>
                <option value="">All</option>{socketFilterOptions[key].map(value => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>)}
            <label className="socket-error-filter"><input type="checkbox" checked={filters.errors} onChange={event => setFilters(current => ({ ...current, errors: event.target.checked }))} /> Errors only</label>
          </div>
          {socketEntries.length === 0 ? (
            <div className="socket-empty compact">Socket events will stream here through the existing SSE log.</div>
          ) : (
            <div ref={socketListRef} className="socket-event-list" onScroll={event => setEventScroll({ top: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight })}>
              <div aria-hidden="true" style={{ height: eventRange.top }} />
              {socketEntries.slice(eventRange.start, eventRange.end).map(entry => <SocketEventRow key={entry.id} entry={entry} selected={selectedLogId === entry.id} onSelect={() => onSelectLog(entry.id)} />)}
              <div aria-hidden="true" style={{ height: eventRange.bottom }} />
            </div>
          )}
        </section>
      </div>

      {schemaModalOpen && (
        <SchemaPacksModal
          packs={schemaPacks}
          types={schemaTypes}
          loading={schemasLoading}
          error={schemasError}
          onClose={() => setSchemaModalOpen(false)}
          onRefresh={onRefreshSchemas}
          onUpload={onUploadSchemaPack}
          onDelete={onDeleteSchemaPack}
          showToast={showToast}
        />
      )}
    </section>
  )
}

function SocketEventRow({ entry, selected, onSelect }: { entry: LogEntry; selected: boolean; onSelect: () => void }) {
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

function ChannelRateCapInput({
  value,
  onCommit,
  showToast,
}: {
  value: number
  onCommit: (rate: number) => Promise<void>
  showToast: (message: string, kind?: 'warn') => void
}) {
  const [draft, setDraft] = useState(String(value))

  useEffect(() => {
    setDraft(String(value))
  }, [value])

  async function commit() {
    const rate = Math.max(0, Number.parseInt(draft || '0', 10) || 0)
    setDraft(String(rate))
    if (rate === value) return
    try {
      await onCommit(rate)
    } catch (err) {
      setDraft(String(value))
      showToast(`Rate cap update failed: ${(err as Error).message}`, 'warn')
    }
  }

  return (
    <input
      className="input rate-cap"
      type="number"
      min="0"
      value={draft}
      title="Recording rate cap (Hz), 0 disables"
      onChange={e => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={e => {
        if (e.key === 'Enter') {
          e.currentTarget.blur()
        }
      }}
    />
  )
}

function BurstBadge({ count, windowMs }: { count?: number; windowMs?: number }) {
  return <span className="burst-badge">{count ?? 0} retained log events / {windowMs ?? 0}ms</span>
}

function SchemaPacksModal({
  packs,
  types,
  loading,
  error,
  onClose,
  onRefresh,
  onUpload,
  onDelete,
  showToast,
}: {
  packs: SchemaPack[]
  types: SchemaTypeDescriptor[]
  loading: boolean
  error: string
  onClose: () => void
  onRefresh: () => void
  onUpload: (file: File) => Promise<void>
  onDelete: (id: string) => Promise<void>
  showToast: (message: string, kind?: 'warn') => void
}) {
  const [uploading, setUploading] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const dragCounter = useRef(0)
  const confirm = useConfirm()

  async function uploadFiles(files: File[]) {
    const accepted = files.filter(file => /\.(proto|zip)$/i.test(file.name))
    const rejected = files.length - accepted.length
    if (!accepted.length) {
      if (rejected) {
        showToast('Only .proto or .zip files are accepted', 'warn')
      }
      return
    }
    setUploading(true)
    const ok: string[] = []
    const fail: { name: string; message: string }[] = []
    for (const file of accepted) {
      try {
        await onUpload(file)
        ok.push(file.name)
      } catch (err) {
        fail.push({ name: file.name, message: (err as Error).message })
      }
    }
    setUploading(false)
    if (ok.length && !fail.length) {
      showToast(
        ok.length === 1
          ? `Loaded schema pack ${ok[0]}`
          : `Loaded ${ok.length} schema packs`,
      )
    } else if (fail.length && !ok.length) {
      const extra = fail.length > 1 ? ` (+${fail.length - 1} more)` : ''
      showToast(`Schema upload failed: ${fail[0].name}: ${fail[0].message}${extra}`, 'warn')
    } else if (ok.length && fail.length) {
      showToast(
        `Loaded ${ok.length}, failed ${fail.length} — ${fail[0].name}: ${fail[0].message}`,
        'warn',
      )
    }
    if (rejected) {
      showToast(`${rejected} file${rejected === 1 ? '' : 's'} skipped (not .proto/.zip)`, 'warn')
    }
  }

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const files = e.target.files ? Array.from(e.target.files) : []
    e.target.value = ''
    if (!files.length) return
    await uploadFiles(files)
  }

  function handleDragEnter(e: DragEvent<HTMLDivElement>) {
    if (!e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
    dragCounter.current += 1
    setDragActive(true)
  }

  function handleDragOver(e: DragEvent<HTMLDivElement>) {
    if (!e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'copy'
  }

  function handleDragLeave(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    e.stopPropagation()
    dragCounter.current = Math.max(0, dragCounter.current - 1)
    if (dragCounter.current === 0) setDragActive(false)
  }

  async function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    e.stopPropagation()
    dragCounter.current = 0
    setDragActive(false)
    const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : []
    if (!files.length || uploading || loading) return
    await uploadFiles(files)
  }

  async function handleDelete(pack: SchemaPack) {
    const ok = await confirm({
      title: 'Delete schema pack?',
      message: <>Schema pack <code className="font-mono text-fg-0">{pack.name}</code> will be deleted.</>,
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await onDelete(pack.id)
      showToast(`Deleted schema pack ${pack.name}`)
    } catch (err) {
      showToast(`Delete failed: ${(err as Error).message}`, 'warn')
    }
  }

  return (
    <div className="modal-scrim" onMouseDown={onClose}>
      <div
        className={`modal schema-modal${dragActive ? ' is-drag' : ''}`}
        onMouseDown={e => e.stopPropagation()}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <div className="modal-head">
          <div>
            <h2>Schema Packs</h2>
            <div className="sub">{packs.length} packs / {types.length} types</div>
          </div>
          <button type="button" className="btn icon ghost ml-auto" onClick={onClose} aria-label="Close">
            <X />
          </button>
        </div>
        <div className="modal-body">
          <label className={`schema-dropzone${dragActive ? ' is-drag' : ''}`}>
            <Download />
            <div className="schema-dropzone-text">
              <strong>{uploading ? 'Uploading…' : 'Drop .proto or .zip files here'}</strong>
              <span>or click to choose one or more files</span>
            </div>
            <input
              type="file"
              accept=".proto,.zip"
              multiple
              onChange={handleFileChange}
              disabled={uploading || loading}
            />
          </label>
          <div className="schema-upload-row">
            <button type="button" className="btn ghost" onClick={onRefresh} disabled={loading}>
              <Refresh /> Refresh
            </button>
          </div>
          {error && <div className="socket-error">{error}</div>}
          <div className="schema-modal-grid">
            <section>
              <div className="panel-label">Loaded packs</div>
              {packs.length === 0 ? (
                <div className="socket-empty compact">No schema packs loaded.</div>
              ) : (
                packs.map(pack => (
                  <div key={pack.id} className="schema-pack-row">
                    <div className="schema-pack-main">
                      <div className="schema-pack-name">{pack.name}</div>
                      <button type="button" className="btn icon ghost" onClick={() => handleDelete(pack)} aria-label={`Delete ${pack.name}`}>
                        <X size={14} />
                      </button>
                    </div>
                    <div className="schema-pack-id" title={pack.id}>{pack.id}</div>
                    <div className="schema-pack-path" title={pack.path}>{pack.path}</div>
                    <div className="schema-pack-count">{pack.types.length} types</div>
                  </div>
                ))
              )}
            </section>
            <section>
              <div className="panel-label">Available types</div>
              <div className="schema-type-list">
                {types.map(type => (
                  <div key={type.full_name} className="schema-type-row">
                    <span title={type.full_name}>{type.full_name}</span>
                    <small>{type.file}</small>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  )
}
