import { useId, useMemo } from 'react'
import { useSchemaStore } from '../stores/useSchemaStore'
import { buildAdapterOptions, useSocketStore } from '../stores/useSocketStore'
import { showToast } from '../stores/useToastStore'
import { JsonEditor } from './JsonEditor'

/** The fields of one socket event, payload as editable JSON text. */
export interface EventFields {
  channel: string
  adapter: string
  type_name: string
  payload: string
}

interface EventFormProps {
  value: EventFields
  onChange: (patch: Partial<EventFields>) => void
  /** Suggestions for the channel field. */
  channelOptions?: string[]
  /**
   * Set when empty fields fall back to a template (a sequence step that uses
   * one): empty options and placeholders say so, e.g. "From template".
   */
  inheritLabel?: string
}

/** Channel, adapter, payload type and payload: the event form shared by dispatch, saved events and timeline steps. */
export function EventForm({ value, onChange, channelOptions, inheritLabel }: EventFormProps) {
  const id = useId()
  const schemaTypes = useSchemaStore(state => state.types)
  const adapterProfiles = useSocketStore(state => state.adapterProfiles)
  const adapterOptions = useMemo(() => buildAdapterOptions(adapterProfiles), [adapterProfiles])
  const selectedType = schemaTypes.find(type => type.full_name === value.type_name)

  function changeType(typeName: string) {
    const example = schemaTypes.find(type => type.full_name === typeName)?.example_json
    onChange(example ? { type_name: typeName, payload: JSON.stringify(example, null, 2) } : { type_name: typeName })
  }

  // Adds `fieldName: null` to the payload object.
  function insertField(fieldName: string) {
    let parsed: unknown
    try {
      parsed = JSON.parse(value.payload || '{}')
    } catch {
      return // The editor already shows the parse error.
    }
    if (parsed === null || Array.isArray(parsed) || typeof parsed !== 'object') {
      showToast('The payload must be a JSON object to insert a field', 'warn')
      return
    }
    onChange({ payload: JSON.stringify({ ...parsed, [fieldName]: null }, null, 2) })
  }

  return (
    <div className="event-form">
      <div className="socket-form-row">
        <label>
          <span>Channel</span>
          <input
            className="input"
            list={channelOptions ? `${id}-channels` : undefined}
            value={value.channel}
            onChange={e => onChange({ channel: e.target.value })}
            placeholder={inheritLabel ?? '/events/example'}
          />
          {channelOptions && (
            <datalist id={`${id}-channels`}>
              {channelOptions.map(item => <option key={item} value={item} />)}
            </datalist>
          )}
        </label>
        <label>
          <span>Adapter</span>
          <select className="select" value={value.adapter} onChange={e => onChange({ adapter: e.target.value })}>
            <option value="">{inheritLabel ?? 'Client default'}</option>
            {adapterOptions.map(option => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
      </div>
      <label className="socket-type-label">
        <span>Payload type</span>
        <select className="select" value={value.type_name} onChange={e => changeType(e.target.value)}>
          <option value="">{inheritLabel ?? 'Raw JSON'}</option>
          {schemaTypes.map(type => (
            <option key={type.full_name} value={type.full_name}>{type.full_name}</option>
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
      <div className="socket-json-label">
        <label htmlFor={`${id}-payload`}>
          {inheritLabel ? `Payload (empty: ${inheritLabel.toLowerCase()})` : selectedType ? 'Payload JSON -> Protobuf' : 'Payload JSON'}
        </label>
        <JsonEditor id={`${id}-payload`} value={value.payload} onChange={payload => onChange({ payload })} />
      </div>
    </div>
  )
}
