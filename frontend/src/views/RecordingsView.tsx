import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { RecordedFrame, RecordingManifest } from '../types'
import { useRecordingStore } from '../stores/useRecordingStore'
import { Braces, Refresh, Send, Sequence, Trash } from '../components/icons'
import { openTimelines } from '../actions'
import { useConfirm } from '../components/ConfirmDialog'
import { SocketEventInspector } from '../components/SocketEventInspector'
import { useNow } from '../hooks/useNow'
import * as api from '../api'
import { formatLocalTimestamp } from '../time'
import { showToast } from '../stores/useToastStore'
import { errorMessage } from '../errors'

export const RecordingsView = memo(function RecordingsView() {
  // Empty uses a name with the start time, so recordings don't all share one.
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const {
    recordings,
    activeId,
    loading,
    error,
    loadRecordings,
    startRecording,
    stopRecording,
    deleteRecording,
  } = useRecordingStore(useShallow(state => ({
    recordings: state.recordings,
    activeId: state.activeId,
    loading: state.loading,
    error: state.error,
    loadRecordings: state.loadRecordings,
    startRecording: state.startRecording,
    stopRecording: state.stopRecording,
    deleteRecording: state.deleteRecording,
  })))
  const confirm = useConfirm()

  const selectedRecording = selectedId ? recordings.find(item => item.id === selectedId) ?? null : null
  // An active recording's duration keeps counting.
  const now = useNow(recordings.some(item => !item.stopped_at) ? 1000 : null)
  // The recorder writes an active recording's counts to disk every 2s;
  // reload at that pace so they move while it records.
  useEffect(() => {
    if (!activeId) return
    const timer = setInterval(() => void loadRecordings(), 2000)
    return () => clearInterval(timer)
  }, [activeId, loadRecordings])
  const totalEvents = useMemo(
    () => recordings.reduce((sum, item) => sum + item.channels.reduce((inner, ch) => inner + ch.events, 0), 0),
    [recordings],
  )

  async function handleStart() {
    try {
      await startRecording(name.trim() || `Recording ${new Date().toLocaleString()}`, description)
      showToast('Recording started')
    } catch (err) {
      showToast(`Recording failed: ${errorMessage(err)}`, 'warn')
    }
  }

  async function handleStop(id: string) {
    try {
      await stopRecording(id)
      showToast('Recording stopped')
    } catch (err) {
      showToast(`Stop failed: ${errorMessage(err)}`, 'warn')
    }
  }

  async function handleDelete(item: RecordingManifest) {
    const ok = await confirm({
      title: 'Delete recording?',
      message: <><code className="font-mono text-fg-0">{item.name}</code> and its captured frames will be removed from disk.</>,
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await deleteRecording(item.id)
      if (selectedId === item.id) setSelectedId('')
      showToast('Recording deleted')
    } catch (err) {
      showToast(`Delete failed: ${errorMessage(err)}`, 'warn')
    }
  }

  function selectRecording(id: string) {
    setSelectedId(id)
  }

  return (
    <section className="socket-panel recordings-panel">
      <div className="socket-head">
        <div className="socket-title">
          <Braces />
          <span>Recordings</span>
          <span className="socket-count">{recordings.length}</span>
        </div>
        <div className="socket-url">{totalEvents} captured frames</div>
        <button type="button" className="btn ghost" onClick={loadRecordings} disabled={loading}>
          <Refresh /> Refresh
        </button>
      </div>

      <div className="recording-body">
        <div className="recording-start-row">
          <input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="Name (defaults to the start time)" aria-label="Recording name" />
          <input className="input" value={description} onChange={e => setDescription(e.target.value)} placeholder="Description" aria-label="Recording description" />
          <button type="button" className="btn primary" onClick={handleStart} disabled={!!activeId || loading}>
            <Send /> Start
          </button>
        </div>
        <div className="recording-hint">
          Records what the real backend and the app exchange on channels set to <b>Real only</b> or <b>Real + fake</b>.
          Channels set to Fake only have no real traffic to record.
        </div>
        {error && <div className="socket-error">{error}</div>}

        <div className="recording-grid">
          <section className="recording-list">
            {recordings.length === 0 ? (
              <div className="socket-empty">No recordings yet.</div>
            ) : recordings.map(item => {
              const events = item.channels.reduce((sum, channel) => sum + channel.events, 0)
              const stopped = item.stopped_at ? new Date(item.stopped_at).getTime() : now
              const duration = Math.max(0, stopped - new Date(item.started_at).getTime())
              const rowClass = selectedId === item.id ? 'recording-row active' : 'recording-row'
              return (
                <div
                  key={item.id}
                  role="button"
                  tabIndex={0}
                  className={rowClass}
                  onClick={() => selectRecording(item.id)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      selectRecording(item.id)
                    }
                  }}
                >
                  <span className="recording-name">{item.name}</span>
                  <span className="recording-meta">
                    {item.channels.length} channels · {events} events · {Math.round(duration / 1000)}s
                  </span>
                  <span className={item.stopped_at ? 'recording-state' : 'recording-state live'}>
                    {item.stopped_at ? 'Stopped' : 'Active'}
                  </span>
                  {!item.stopped_at ? (
                    <button
                      type="button"
                      className="btn small recording-stop"
                      onClick={e => {
                        e.stopPropagation()
                        void handleStop(item.id)
                      }}
                    >
                      Stop
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn icon ghost danger"
                      onClick={e => {
                        e.stopPropagation()
                        void handleDelete(item)
                      }}
                      aria-label={`Delete ${item.name}`}
                    >
                      <Trash size={14} />
                    </button>
                  )}
                </div>
              )
            })}
          </section>

          <RecordingDetail
            id={selectedId}
            key={selectedId || 'empty'}
            manifest={selectedRecording}
          />
        </div>
      </div>
    </section>
  )
})

function RecordingDetail({
  id,
  manifest,
}: {
  id: string
  manifest: RecordingManifest | null
}) {
  const firstChannel = manifest?.channels[0]?.channel ?? ''
  const [channel, setChannel] = useState('')
  const [frames, setFrames] = useState<RecordedFrame[]>([])
  const [offset, setOffset] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selectedFrame, setSelectedFrame] = useState<RecordedFrame | null>(null)
  const controller = useRef<AbortController | null>(null)
  const loadPage = useCallback(async (nextOffset: number, pageChannel = channel) => {
    if (!id || !pageChannel) return
    controller.current?.abort()
    const request = new AbortController()
    controller.current = request
    setLoading(true)
    setError('')
    try {
      const data = await api.fetchRecordingFrames(id, pageChannel, nextOffset, 100, request.signal)
      if (request.signal.aborted) return
      const page = Array.isArray(data.frames) ? data.frames : []
      setFrames(page)
      setOffset(nextOffset)
      setSelectedFrame(null)
    } catch (err) {
      if (!request.signal.aborted) setError(errorMessage(err))
    } finally {
      if (!request.signal.aborted) setLoading(false)
    }
  }, [channel, id])

  // The parent keys this component by recording; picking a channel clears
  // the previous one's frames and loads the first page.
  function selectChannel(next: string) {
    setChannel(next)
    setFrames([])
    setOffset(0)
    setSelectedFrame(null)
    setError('')
    void loadPage(0, next)
  }

  useEffect(() => () => controller.current?.abort(), [])

  if (!manifest) {
    return <section className="recording-detail socket-empty">Select a recording to inspect its manifest.</section>
  }
  const selectedEvent = selectedFrame ? recordedFrameEvent(selectedFrame, manifest.started_at) : null
  const channelTotal = manifest.channels.find(item => item.channel === channel)?.events
  const hasMore = channelTotal === undefined ? frames.length === 100 : offset + frames.length < channelTotal
  return (
    <section className="recording-detail">
      <div className="panel-label flex items-center justify-between gap-2">
        <span>{manifest.id}</span>
        {manifest.stopped_at && (
          <button type="button" className="btn ghost" onClick={() => void makeTimeline(manifest)} title="Save the real backend's events, with their timing, as a timeline you can play">
            <Sequence size={14} /> Make timeline
          </button>
        )}
      </div>
      <div className="recording-channel-list">
        {manifest.channels.map(item => (
          <button key={item.channel} type="button" className={channel === item.channel ? 'quick-template active' : 'quick-template'} onClick={() => selectChannel(item.channel)}>
            <span>{item.channel}</span>
            <small>{item.events} events / {item.dropped} capped / {item.queue_dropped ?? 0} queued</small>
          </button>
        ))}
      </div>
      <div className="panel-label">Recorded frames {channel && `· ${channel}`}</div>
      {error && <div className="socket-error">{error}</div>}
      {loading && <div className="socket-empty compact">Loading frames…</div>}
      {!loading && !frames.length && <div className="socket-empty compact">{channel ? 'No frames in this channel.' : firstChannel ? 'Select a channel to load frames.' : 'No channels recorded.'}</div>}
      {!!frames.length && <>
        <div className="recording-frame-list">
          {frames.map((frame, index) => {
            const frameTime = new Date(Date.parse(manifest.started_at) + frame.ts_ms)
            const timestamp = Number.isNaN(frameTime.getTime()) ? `${frame.ts_ms}ms from recording start` : frameTime.toISOString()
            return <button key={`${frame.ts_ms}-${index}`} type="button" className={`socket-event-row recording-frame-row${selectedFrame === frame ? ' selected' : ''}`} onClick={() => setSelectedFrame(frame)}>
            <span className="time" title={`${timestamp} · +${frame.ts_ms}ms from recording start`}>{Number.isNaN(frameTime.getTime()) ? `${frame.ts_ms}ms` : `${formatLocalTimestamp(timestamp)} · +${frame.ts_ms}ms`}</span>
            <span className="method">{frame.direction}</span><span className="path">{frame.channel}</span>
            <span className="status">{frame.frame_kind}</span><span className="payload">{frame.decoded?.alias || frame.decode_error || frame.decoded?.type_name || 'raw'}</span>
          </button>})}
        </div>
        <div className="recording-pagination">
          <span>{offset + 1}–{offset + frames.length}{channelTotal ? ` of ${channelTotal}` : ''}</span>
          <button type="button" className="btn ghost" disabled={loading || offset === 0} onClick={() => void loadPage(Math.max(0, offset - 100))}>Previous</button>
          <button type="button" className="btn ghost" disabled={loading || !hasMore} onClick={() => void loadPage(offset + frames.length)}>Next</button>
        </div>
      </>}
      {selectedEvent && <div className="recorded-frame-inspector"><SocketEventInspector entry={selectedEvent} /></div>}
    </section>
  )
}

function recordedFrameEvent(frame: RecordedFrame, startedAt: string) {
  const bytes = Uint8Array.from(atob(frame.raw_b64), char => char.charCodeAt(0))
  const decodedPayload = frame.decoded?.payload_json
  const recordedAt = Date.parse(startedAt)
  return {
    type: 'SOCKET' as const,
    method: 'FRAME',
    path: frame.channel,
    timestamp: Number.isNaN(recordedAt) ? `${frame.ts_ms}ms from recording start` : new Date(recordedAt + frame.ts_ms).toISOString(),
    direction: frame.direction,
    source: 'recording',
    channel: frame.channel,
    frame_kind: frame.frame_kind,
    request_body: frame.frame_kind === 'text' ? new TextDecoder().decode(bytes) : undefined,
    request_payload: {
      size_bytes: bytes.length,
      captured_bytes: bytes.length,
      content_type: frame.frame_kind === 'text' ? 'text/plain; charset=utf-8' : 'application/octet-stream',
      capture_status: bytes.length ? 'captured' as const : 'empty' as const,
      raw_base64: frame.raw_b64,
    },
    type_name: frame.decoded?.type_name,
    alias: frame.decoded?.alias,
    decoded_payload: decodedPayload === undefined ? undefined : typeof decodedPayload === 'string' ? decodedPayload : JSON.stringify(decodedPayload),
    decode_error: frame.decode_error,
  }
}

/** Saves a stopped recording's backend events as a timeline and opens Timelines. */
async function makeTimeline(manifest: RecordingManifest) {
  try {
    const { timeline, skipped, truncated } = await api.recordingTimeline(manifest.id)
    await openTimelines(timeline.id)
    const notes = [skipped ? `${skipped} other frames left out` : '', truncated ? `cut at ${timeline.steps.length} steps` : ''].filter(Boolean)
    showToast(`Timeline "${timeline.name}" created with ${timeline.steps.length} steps${notes.length ? ` (${notes.join(', ')})` : ''}`)
  } catch (err) {
    showToast(`Could not make a timeline: ${errorMessage(err)}`, 'warn')
  }
}
