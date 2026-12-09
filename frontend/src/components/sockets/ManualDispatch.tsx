import { useState } from 'react'
import * as api from '../../api'
import { showToast } from '../../stores/useToastStore'
import { Bookmark, Send } from '../icons'
import { saveAsTemplate } from '../../actions'
import { errorMessage } from '../../errors'
import { reportDispatch } from '../../dispatchToast'
import { EventForm, type EventFields } from '../EventForm'

const DEFAULT_PAYLOAD = `{
  "type": "example.event",
  "message": "Hello from Ditto"
}`

interface ManualDispatchProps {
  /** Suggestions for the channel field. */
  visibleChannels: string[]
}

/** Sends a hand-written payload, optionally encoded as a protobuf type, to a channel. */
export function ManualDispatch({ visibleChannels }: ManualDispatchProps) {
  const [event, setEvent] = useState<EventFields>({ channel: '', adapter: '', type_name: '', payload: DEFAULT_PAYLOAD })
  const [dispatching, setDispatching] = useState(false)
  const [error, setError] = useState('')

  // The event with its payload parsed, or null after reporting why not.
  function parsedEvent() {
    const channel = event.channel.trim()
    if (!channel) {
      setError('Channel is required')
      return null
    }
    try {
      const payload: unknown = JSON.parse(event.payload)
      setError('')
      return { channel, payload, adapter: event.adapter, type_name: event.type_name || undefined }
    } catch (err) {
      setError(`Invalid JSON: ${errorMessage(err)}`)
      return null
    }
  }

  async function handleDispatch() {
    const parsed = parsedEvent()
    if (!parsed) return
    setDispatching(true)
    try {
      reportDispatch(await api.dispatchSocketEvent(parsed), parsed.channel)
    } catch (err) {
      showToast(`Dispatch failed: ${errorMessage(err)}`, 'warn')
    } finally {
      setDispatching(false)
    }
  }

  return (
    <section className="socket-dispatcher">
      <div className="panel-label">Manual dispatch</div>
      <EventForm value={event} onChange={patch => setEvent(current => ({ ...current, ...patch }))} channelOptions={visibleChannels} />
      {error && <div className="socket-error">{error}</div>}
      <div className="socket-actions">
        <button
          type="button"
          className="btn ghost"
          onClick={() => {
            const parsed = parsedEvent()
            if (parsed) saveAsTemplate(parsed)
          }}
          title="Keep this event in Saved events to send it again"
        >
          <Bookmark /> Save event
        </button>
        <button type="button" className="btn primary" onClick={handleDispatch} disabled={dispatching}>
          <Send /> Dispatch
        </button>
      </div>
    </section>
  )
}
