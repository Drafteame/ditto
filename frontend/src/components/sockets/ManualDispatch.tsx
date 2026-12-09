import { useMemo, useState } from 'react'
import * as api from '../../api'
import { useSchemaStore } from '../../stores/useSchemaStore'
import { buildAdapterOptions, useSocketStore } from '../../stores/useSocketStore'
import { showToast } from '../../stores/useToastStore'
import { Bookmark, Send } from '../icons'
import { saveAsTemplate } from '../../actions'
import { errorMessage } from '../../errors'
import { reportDispatch } from '../../dispatchToast'

const DEFAULT_PAYLOAD = `{
  "type": "example.event",
  "message": "Hello from Ditto"
}`

interface ManualDispatchProps {
  channel: string
  onChannelChange: (channel: string) => void
  /** Suggestions for the channel field. */
  visibleChannels: string[]
}

/** Sends a hand-written payload, optionally encoded as a protobuf type, to a channel. */
export function ManualDispatch({ channel, onChannelChange: setChannel, visibleChannels }: ManualDispatchProps) {
  const schemaTypes = useSchemaStore(state => state.types)
  const adapterProfiles = useSocketStore(state => state.adapterProfiles)
  const adapterOptions = useMemo(() => buildAdapterOptions(adapterProfiles), [adapterProfiles])
  const [adapter, setAdapter] = useState<string>('')
  const [typeName, setTypeName] = useState('')
  const [payload, setPayload] = useState(DEFAULT_PAYLOAD)
  const [dispatching, setDispatching] = useState(false)
  const [jsonError, setJsonError] = useState('')

  const selectedType = useMemo(
    () => schemaTypes.find(type => type.full_name === typeName) ?? null,
    [schemaTypes, typeName],
  )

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
      setJsonError(`Invalid JSON: ${errorMessage(err)}`)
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
      reportDispatch(result, selectedChannel)
    } catch (err) {
      showToast(`Dispatch failed: ${errorMessage(err)}`, 'warn')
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

  // Adds `fieldName: null` to the payload object; errors stay out of the
  // state updater.
  function insertField(fieldName: string) {
    let parsed: unknown
    try {
      parsed = JSON.parse(payload || '{}')
    } catch (err) {
      setJsonError(`Invalid JSON: ${errorMessage(err)}`)
      return
    }
    if (parsed === null || Array.isArray(parsed) || typeof parsed !== 'object') {
      setJsonError('Payload must be a JSON object to insert a field')
      return
    }
    setPayload(JSON.stringify({ ...parsed, [fieldName]: null }, null, 2))
  }

  return (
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
          className="btn ghost"
          onClick={() => {
            try {
              saveAsTemplate({ channel: channel.trim(), payload: JSON.parse(payload), adapter, type_name: typeName || undefined })
            } catch (err) {
              setJsonError(`Invalid JSON: ${errorMessage(err)}`)
            }
          }}
          title="Keep this event as a reusable template"
        >
          <Bookmark /> Save as template
        </button>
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
  )
}
