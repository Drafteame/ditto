import { Fragment, useState, useEffect, useCallback, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import type { Mock, ResponseMode, SequenceStep } from '../types'
import * as api from '../api'
import { useCopy } from '../hooks/useCopy'
import { useSearch } from '../hooks/useSearch'
import { statusClass } from '../status'
import { Alert, Braces, Check, ChevronRight, Copy, Plus, Refresh, Trash, X } from './icons'
import { SearchBar } from './SearchBar'
import { useConfirm } from './ConfirmDialog'

export interface SequenceStepDraft {
  status: number
  body: string // JSON as editable text
  delay: number
}

export interface MockEditorState {
  editingId: string | null // null = creating new
  method: string
  path: string
  status: number
  delay: number
  body: string
  responseHeaders: string
  matchQuery: string
  matchHeaders: string
  matchBody: string
  matchOpen: boolean
  responseMode: ResponseMode
  sequenceSteps: SequenceStepDraft[]
  sequenceOnEnd: 'loop' | 'stay' | 'reset' | 'proxy'
  sequenceCurrentStep: number
}

function makeDefaultStep(status: number, body: string): SequenceStepDraft {
  return { status, body, delay: 0 }
}

function sequenceStepsFromMock(mock: Mock): SequenceStepDraft[] {
  const steps = mock.sequence?.steps ?? []
  return steps.map(s => ({
    status: s.status || 200,
    body: jsonToText(s.body),
    delay: s.delay_ms || 0,
  }))
}

function jsonToText(v: unknown): string {
  try {
    return JSON.stringify(v, null, 2)
  } catch {
    return ''
  }
}

function truncatePreview(text: string, maxLines = 6): string {
  if (!text) return ''
  const lines = text.split('\n')
  if (lines.length <= maxLines) return text
  return lines.slice(0, maxLines).join('\n') + '\n…'
}

interface MockEditorModalProps {
  state: MockEditorState
  onClose: () => void
  onSaved: () => void
  showToast: (message: string, kind?: 'warn') => void
}

export function createNewMockState(
  method: string,
  path: string,
  status: number,
  responseBody?: string,
  headers?: Record<string, string>,
): MockEditorState {
  let cleanPath = path || ''
  let queryString = ''
  const queryIdx = cleanPath.indexOf('?')
  if (queryIdx >= 0) {
    queryString = cleanPath.slice(queryIdx + 1)
    cleanPath = cleanPath.slice(0, queryIdx)
  }

  let prettyBody: string
  try {
    prettyBody = JSON.stringify(JSON.parse(responseBody || '{}'), null, 2)
  } catch {
    prettyBody = responseBody || '{}'
  }

  const matchQuery = queryString
    ? new URLSearchParams(queryString).toString().split('&').join('\n')
    : ''

  return {
    editingId: null,
    method: method || 'GET',
    path: cleanPath,
    status: status || 200,
    delay: 0,
    body: prettyBody,
    responseHeaders: mapToLines(headers, ': '),
    matchQuery,
    matchHeaders: '',
    matchBody: '',
    matchOpen: !!queryString,
    responseMode: 'static',
    sequenceSteps: [],
    sequenceOnEnd: 'loop',
    sequenceCurrentStep: 0,
  }
}

export function createEditMockState(mock: Mock): MockEditorState {
  let prettyBody: string
  try {
    prettyBody = JSON.stringify(mock.body, null, 2)
  } catch {
    prettyBody = JSON.stringify(mock.body)
  }

  const match = mock.match || {}
  const pills = getMatchPillCount(match)

  return {
    editingId: mock.source,
    method: mock.method,
    path: mock.path,
    status: mock.status,
    delay: mock.delay_ms || 0,
    body: prettyBody,
    responseHeaders: mapToLines(mock.headers, ': '),
    matchQuery: mapToLines(match.query, '='),
    matchHeaders: mapToLines(match.headers, ': '),
    matchBody: match.body ? JSON.stringify(match.body, null, 2) : '',
    matchOpen: pills > 0,
    responseMode: mock.response_mode === 'sequence' ? 'sequence' : 'static',
    sequenceSteps: sequenceStepsFromMock(mock),
    sequenceOnEnd: mock.sequence?.on_end ?? 'loop',
    sequenceCurrentStep: mock.sequence?.current_step ?? 0,
  }
}

function mapToLines(obj: Record<string, string> | undefined, separator: string): string {
  if (!obj) return ''
  return Object.entries(obj)
    .map(([k, v]) => `${k}${separator}${v}`)
    .join('\n')
}

function linesToMap(text: string, separator: string): Record<string, string> | null {
  if (!text?.trim()) return null
  const result: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const sepIdx = trimmed.indexOf(separator)
    if (sepIdx <= 0) continue
    const key = trimmed.slice(0, sepIdx).trim()
    const value = trimmed.slice(sepIdx + separator.length).trim()
    if (key) result[key] = value
  }
  return Object.keys(result).length > 0 ? result : null
}

function getMatchPillCount(match: Mock['match']): number {
  if (!match) return 0
  let count = 0
  if (match.query) count += Object.keys(match.query).length
  if (match.headers) count += Object.keys(match.headers).length
  if (match.body && Object.keys(match.body).length > 0) count++
  return count
}

function syncOverlayScroll(
  textarea: HTMLTextAreaElement | null,
  mirror: HTMLPreElement | null,
) {
  if (!textarea || !mirror) return
  mirror.scrollTop = textarea.scrollTop
  mirror.scrollLeft = textarea.scrollLeft
}

function scrollMatchInEditableOverlay(
  textarea: HTMLTextAreaElement | null,
  mirror: HTMLPreElement | null,
  match: HTMLElement | null,
) {
  if (!textarea || !mirror || !match) return

  const targetTop = Math.max(0, match.offsetTop - textarea.clientHeight / 3)
  const targetLeft = Math.max(0, match.offsetLeft - textarea.clientWidth / 3)

  textarea.scrollTop = targetTop
  textarea.scrollLeft = targetLeft
  mirror.scrollTop = targetTop
  mirror.scrollLeft = targetLeft
}

function JsonEditor({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const preRef = useRef<HTMLPreElement>(null)
  const matchRefs = useRef<Array<HTMLSpanElement | null>>([])
  // Tracks whether the current idx change was triggered by an explicit go()
  // call (Enter / arrow buttons) vs. an automatic reset from query change.
  const explicitNavRef = useRef(false)
  // Tracks the last query we scrolled to, so we can ignore match recalculations
  // caused by the textarea value changing (not by the user typing a new query).
  const lastScrolledQueryRef = useRef('')

  const search = useSearch(value)
  const { copied, handleCopy } = useCopy(value)

  // Highlighted content rendered in the pre overlay
  const highlightedContent = useMemo(() => {
    const q = search.query.trim()
    if (!q || search.matches.length === 0) return value
    const parts: ReactNode[] = []
    let last = 0
    search.matches.forEach((start, i) => {
      const end = start + q.length
      if (start > last) parts.push(value.slice(last, start))
      parts.push(
        <span
          key={`${start}-${i}`}
          ref={el => {
            matchRefs.current[i] = el
          }}
          className={i === search.idx ? 'match active' : 'match'}
        >
          {value.slice(start, end)}
        </span>,
      )
      last = end
    })
    if (last < value.length) parts.push(value.slice(last))
    return parts
  }, [value, search.query, search.matches, search.idx])

  // Keep the pre scroll in sync with the textarea scroll
  const syncScroll = useCallback(() => {
    syncOverlayScroll(textareaRef.current, preRef.current)
  }, [])

  // Explicit navigation (Enter / ↑↓ buttons): focus + select + scroll.
  // Only acts when goExplicit() set the flag — ignores changes caused by editing.
  useEffect(() => {
    if (!explicitNavRef.current || search.matches.length === 0) return
    explicitNavRef.current = false
    const start = search.matches[search.idx]
    const end = start + search.query.trim().length
    requestAnimationFrame(() => {
      const ta = textareaRef.current
      const activeMatch = matchRefs.current[search.idx]
      if (!ta) return
      ta.focus({ preventScroll: true })
      ta.setSelectionRange(start, end)
      scrollMatchInEditableOverlay(ta, preRef.current, activeMatch)
    })
  }, [search.idx, search.matches, search.query])

  // Query-change navigation: scroll to the first match only when the search
  // query itself changes. We guard with a ref so that match recalculations
  // caused by typing in the textarea (same query, different text) are ignored.
  useEffect(() => {
    if (lastScrolledQueryRef.current === search.query) return
    lastScrolledQueryRef.current = search.query
    if (!search.query.trim() || search.matches.length === 0) return
    requestAnimationFrame(() => {
      scrollMatchInEditableOverlay(textareaRef.current, preRef.current, matchRefs.current[0])
    })
  }, [search.query, search.matches])

  // Wraps go() so the effect above knows it was an intentional navigation
  const goExplicit = useCallback(
    (dir: 1 | -1) => {
      explicitNavRef.current = true
      search.go(dir)
    },
    [search.go],
  )

  const { error, lineCount } = useMemo(() => {
    const lines = value.split('\n').length
    if (!value.trim()) return { error: null as string | null, lineCount: lines }
    try {
      JSON.parse(value)
      return { error: null, lineCount: lines }
    } catch (e) {
      return { error: (e as Error).message, lineCount: lines }
    }
  }, [value])

  const handleFormat = useCallback(() => {
    const text = value.trim()
    if (!text) return
    // Save scroll before onChange so the viewport doesn't jump after reformatting.
    const savedScroll = textareaRef.current?.scrollTop ?? 0
    const restoreScroll = () =>
      requestAnimationFrame(() => {
        if (textareaRef.current) textareaRef.current.scrollTop = savedScroll
        if (preRef.current) preRef.current.scrollTop = savedScroll
      })
    try {
      onChange(JSON.stringify(JSON.parse(text), null, 2))
      restoreScroll()
      return
    } catch {
      // Not valid JSON yet; retry without trailing commas below.
    }
    try {
      // Strip trailing commas before } or ] and retry
      const cleaned = text.replace(/,(\s*[}\]])/g, '$1')
      onChange(JSON.stringify(JSON.parse(cleaned), null, 2))
      restoreScroll()
    } catch {
      // Still invalid: leave the text as typed; the editor shows the parse error.
    }
  }, [value, onChange])

  return (
    <div className="json-editor">
      <SearchBar {...search} go={goExplicit}>
        <button
          type="button"
          className="btn ghost icon"
          style={{ width: 22, height: 22 }}
          disabled={!value.trim()}
          onClick={handleFormat}
          title="Format JSON"
        >
          <Braces size={12} />
        </button>
        <button
          type="button"
          className="btn ghost icon"
          style={{ width: 22, height: 22, color: copied ? 'var(--accent)' : undefined }}
          onClick={handleCopy}
          title="Copy JSON"
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
        </button>
      </SearchBar>
      <div className="json-editor-overlay">
        <pre ref={preRef} className="json-editor-pre" aria-hidden="true">
          {highlightedContent}
        </pre>
        <textarea
          ref={textareaRef}
          value={value}
          onChange={e => onChange(e.target.value)}
          onScroll={syncScroll}
          spellCheck={false}
        />
      </div>
      <div className={`json-status ${error ? 'err' : 'ok'}`}>
        {error ? (
          <>
            <Alert />
            <span>{error}</span>
          </>
        ) : (
          <>
            <Check />
            <span>Valid JSON · {lineCount} lines</span>
          </>
        )}
      </div>
    </div>
  )
}

export function MockEditorModal({
  state: initial,
  onClose,
  onSaved,
  showToast,
}: MockEditorModalProps) {
  const [method, setMethod] = useState(initial.method)
  const [path, setPath] = useState(initial.path)
  const [status, setStatus] = useState(initial.status)
  const [delay, setDelay] = useState(initial.delay)
  const [body, setBody] = useState(initial.body)
  const [responseHeaders, setResponseHeaders] = useState(initial.responseHeaders)
  const [matchQuery, setMatchQuery] = useState(initial.matchQuery)
  const [matchHeaders, setMatchHeaders] = useState(initial.matchHeaders)
  const [matchBody, setMatchBody] = useState(initial.matchBody)
  const [matchOpen, setMatchOpen] = useState(initial.matchOpen)
  const [responseMode, setResponseMode] = useState<ResponseMode>(initial.responseMode)
  const [sequenceSteps, setSequenceSteps] = useState<SequenceStepDraft[]>(initial.sequenceSteps)
  const [sequenceOnEnd, setSequenceOnEnd] = useState(initial.sequenceOnEnd)
  const [sequenceCurrentStep, setSequenceCurrentStep] = useState(initial.sequenceCurrentStep)
  const [editingStepIndex, setEditingStepIndex] = useState<number | null>(null)
  const stepEditorRef = useRef<HTMLDivElement | null>(null)
  const confirm = useConfirm()

  useEffect(() => {
    if (editingStepIndex !== null) {
      stepEditorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }, [editingStepIndex])

  useEffect(() => {
    setMethod(initial.method)
    setPath(initial.path)
    setStatus(initial.status)
    setDelay(initial.delay)
    setBody(initial.body)
    setResponseHeaders(initial.responseHeaders)
    setMatchQuery(initial.matchQuery)
    setMatchHeaders(initial.matchHeaders)
    setMatchBody(initial.matchBody)
    setMatchOpen(initial.matchOpen)
    setResponseMode(initial.responseMode)
    setSequenceSteps(initial.sequenceSteps)
    setSequenceOnEnd(initial.sequenceOnEnd)
    setSequenceCurrentStep(initial.sequenceCurrentStep)
    setEditingStepIndex(null)
  }, [initial])

  const switchToSequence = useCallback(() => {
    setResponseMode('sequence')
    // Seed with a step built from the current static body so the user
    // doesn't start from empty.
    setSequenceSteps(prev => {
      if (prev.length > 0) return prev
      return [makeDefaultStep(status || 200, body || '{}')]
    })
  }, [body, status])

  const handleSave = useCallback(async () => {
    let parsedBody: unknown
    try {
      parsedBody = JSON.parse(body)
    } catch (err) {
      showToast(`Invalid JSON in response body: ${(err as Error).message}`, 'warn')
      return
    }

    const match: Record<string, unknown> = {}
    const queryMap = linesToMap(matchQuery, '=')
    const headersMap = linesToMap(matchHeaders, ':')
    const responseHeadersMap = linesToMap(responseHeaders, ':')

    if (queryMap) match.query = queryMap
    if (headersMap) match.headers = headersMap
    if (matchBody.trim()) {
      try {
        match.body = JSON.parse(matchBody)
      } catch (err) {
        showToast(`Invalid JSON in match body: ${(err as Error).message}`, 'warn')
        return
      }
    }

    const mock: Record<string, unknown> = {
      method,
      path,
      status,
      body: parsedBody,
      delay_ms: delay,
    }
    if (responseHeadersMap) mock.headers = responseHeadersMap
    if (Object.keys(match).length > 0) mock.match = match

    // Always persist both static body AND sequence steps when the user has
    // defined any — response_mode decides which one the backend serves.
    if (sequenceSteps.length > 0) {
      const serialized: SequenceStep[] = []
      for (let i = 0; i < sequenceSteps.length; i++) {
        const s = sequenceSteps[i]
        let parsedStepBody: unknown
        try {
          parsedStepBody = s.body.trim() ? JSON.parse(s.body) : null
        } catch (err) {
          showToast(
            `Invalid JSON in step ${i + 1}: ${(err as Error).message}`,
            'warn',
          )
          return
        }
        serialized.push({
          status: s.status || 200,
          body: parsedStepBody,
          delay_ms: s.delay || 0,
        })
      }
      mock.sequence = { steps: serialized, on_end: sequenceOnEnd }
    }
    mock.response_mode = responseMode

    try {
      const result = await api.saveMock(
        mock as unknown as Omit<Mock, 'enabled' | 'source'>,
        initial.editingId,
      )
      if (result.disabled_duplicates?.length) {
        showToast(
          `${result.disabled_duplicates.length} duplicate mock(s) auto-disabled`,
          'warn',
        )
      }
      onClose()
      onSaved()
    } catch (err) {
      showToast(`Failed to save mock: ${(err as Error).message}`, 'warn')
    }
  }, [
    method,
    path,
    status,
    delay,
    body,
    matchQuery,
    matchHeaders,
    responseHeaders,
    matchBody,
    responseMode,
    sequenceSteps,
    sequenceOnEnd,
    initial.editingId,
    onClose,
    onSaved,
    showToast,
  ])

  const handleDelete = useCallback(async () => {
    if (initial.editingId === null) return
    const ok = await confirm({
      title: 'Delete mock?',
      message: (
        <>
          <code className="font-mono text-fg-0">
            {method} {path}
          </code>{' '}
          will be removed and its JSON file deleted from disk.
        </>
      ),
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await api.deleteMock(initial.editingId)
      onClose()
      onSaved()
      showToast('Mock deleted')
    } catch (err) {
      showToast(`Failed to delete mock: ${(err as Error).message}`, 'warn')
    }
  }, [initial.editingId, method, path, confirm, onClose, onSaved, showToast])

  const handleOverlayMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (e.target === e.currentTarget) onClose()
    },
    [onClose],
  )

  const handleResetCounter = useCallback(async () => {
    if (initial.editingId === null) return
    try {
      await api.resetSequence(initial.editingId)
      setSequenceCurrentStep(0)
      showToast('Sequence counter reset')
    } catch (err) {
      showToast(`Failed to reset counter: ${(err as Error).message}`, 'warn')
    }
  }, [initial.editingId, showToast])

  const addStep = useCallback(() => {
    setSequenceSteps(prev => {
      const base = prev.length > 0 ? prev[prev.length - 1] : { status: status || 200, body: '{}', delay: 0 }
      const next = [...prev, { status: base.status || 200, body: base.body || '{}', delay: 0 }]
      setEditingStepIndex(next.length - 1)
      return next
    })
  }, [status])

  const updateStep = useCallback((index: number, patch: Partial<SequenceStepDraft>) => {
    setSequenceSteps(prev => prev.map((s, i) => (i === index ? { ...s, ...patch } : s)))
  }, [])

  const removeStep = useCallback((index: number) => {
    setSequenceSteps(prev => prev.filter((_, i) => i !== index))
    setEditingStepIndex(prev => (prev === index ? null : prev !== null && prev > index ? prev - 1 : prev))
  }, [])

  const isEditing = initial.editingId !== null
  const sequenceExhausted =
    sequenceSteps.length > 0 &&
    (sequenceOnEnd === 'reset' || sequenceOnEnd === 'proxy') &&
    sequenceCurrentStep >= sequenceSteps.length
  const nextStepForDisplay =
    sequenceSteps.length > 0
      ? ((sequenceCurrentStep % sequenceSteps.length) + sequenceSteps.length) % sequenceSteps.length
      : 0

  return (
    <div onMouseDown={handleOverlayMouseDown} className="modal-scrim">
      <div onMouseDown={e => e.stopPropagation()} className="modal">
        <div className="modal-head">
          <h2>{isEditing ? 'Edit mock' : 'Save as mock'}</h2>
          <span className="sub">
            {method} {path}
          </span>
          <div className="flex-1" />
          <button type="button" className="btn ghost icon" onClick={onClose} aria-label="Close">
            <X />
          </button>
        </div>

        <div className="modal-body">
          <div className="grid-2">
            <div className="fld">
              <label>Method</label>
              <select className="select" value={method} onChange={e => setMethod(e.target.value)}>
                {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(m => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </div>
            <div className="fld">
              <label>Path</label>
              <input
                className="input"
                value={path}
                onChange={e => setPath(e.target.value)}
                placeholder="/tickets-bff/tkt_*"
              />
            </div>
            <div className="fld">
              <label>Status</label>
              <input
                className={`input ${statusClass(status)}`}
                type="number"
                value={status}
                onChange={e => setStatus(parseInt(e.target.value) || 200)}
              />
            </div>
            <div className="fld">
              <label>Delay (ms)</label>
              <input
                className="input"
                type="number"
                value={delay}
                onChange={e => setDelay(parseInt(e.target.value) || 0)}
              />
            </div>
          </div>

          <div className="fld">
            <label>Response mode</label>
            <div className="seg" role="tablist" aria-label="Response mode">
              <button
                type="button"
                role="tab"
                aria-selected={responseMode === 'static'}
                className={responseMode === 'static' ? 'active' : ''}
                onClick={() => setResponseMode('static')}
              >
                Static
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={responseMode === 'sequence'}
                className={responseMode === 'sequence' ? 'active' : ''}
                onClick={switchToSequence}
              >
                Sequence
              </button>
            </div>
          </div>

          {responseMode === 'static' ? (
            <>
              <div className="fld">
                <label>Response body (JSON)</label>
                <JsonEditor value={body} onChange={setBody} />
              </div>
              <div className="fld">
                <label>Response headers <span className="text-fg-3">(one per line, key: value)</span></label>
                <textarea className="input" rows={3} value={responseHeaders} onChange={e => setResponseHeaders(e.target.value)} spellCheck={false} />
              </div>
            </>
          ) : (
            <div className="seq-editor">
              <div className="seq-editor-head">
                <div className="seg">
                  <button
                    type="button"
                    className={sequenceOnEnd === 'loop' ? 'active' : ''}
                    onClick={() => setSequenceOnEnd('loop')}
                  >
                    Loop
                  </button>
                  <button
                    type="button"
                    className={sequenceOnEnd === 'stay' ? 'active' : ''}
                    onClick={() => setSequenceOnEnd('stay')}
                  >
                    Stay on last
                  </button>
                  <button
                    type="button"
                    className={sequenceOnEnd === 'reset' ? 'active' : ''}
                    onClick={() => setSequenceOnEnd('reset')}
                  >
                    Reset
                  </button>
                  <button
                    type="button"
                    className={sequenceOnEnd === 'proxy' ? 'active' : ''}
                    onClick={() => setSequenceOnEnd('proxy')}
                  >
                    Proxy after end
                  </button>
                </div>
                <div className="flex-1" />
                {isEditing && (
                  <button type="button" className="btn ghost" onClick={handleResetCounter}>
                    <Refresh size={14} /> Reset counter
                  </button>
                )}
              </div>

              {sequenceSteps.length > 0 && (
                <div className="seq-editor-status">
                  <span>
                    {sequenceExhausted
                      ? sequenceOnEnd === 'proxy'
                        ? <>Sequence exhausted. Next call goes to the <b>real backend</b>.</>
                        : <>Sequence exhausted. Next call returns the <b>fallback body</b>.</>
                      : <>Next call returns <b>step {nextStepForDisplay + 1}</b> of {sequenceSteps.length}.</>}
                  </span>
                </div>
              )}

              <div className="seq-timeline">
                {sequenceSteps.map((step, i) => {
                  const active = i === nextStepForDisplay
                  const editing = i === editingStepIndex
                  return (
                    <Fragment key={i}>
                      <div
                        className={`seq-step ${active ? 'active' : ''} ${editing ? 'editing' : ''}`}
                      >
                        <span className="n">step {i + 1}</span>
                        <h4>
                          <span className={`tag-type ${statusClass(step.status)}`}>
                            {step.status}
                          </span>
                          {active && <span className="next-tag">NEXT</span>}
                        </h4>
                        <pre className="preview">{truncatePreview(step.body)}</pre>
                        <div className="row-actions">
                          <button
                            type="button"
                            className={`btn ghost ${editing ? 'active' : ''}`}
                            style={{ flex: 1 }}
                            onClick={() => setEditingStepIndex(prev => (prev === i ? null : i))}
                          >
                            {editing ? 'Editing…' : 'Edit'}
                          </button>
                          <button
                            type="button"
                            className="btn ghost"
                            aria-label={`Delete step ${i + 1}`}
                            onClick={() => removeStep(i)}
                          >
                            <Trash size={12} />
                          </button>
                        </div>
                      </div>
                      <div className="seq-arrow">
                        <ChevronRight size={18} />
                      </div>
                    </Fragment>
                  )
                })}
                <button type="button" className="seq-end" onClick={addStep}>
                  <Plus size={18} />
                  <div style={{ marginTop: 6 }}>Add step</div>
                </button>
              </div>

              {editingStepIndex !== null && sequenceSteps[editingStepIndex] && (
                <div className="seq-step-editor" ref={stepEditorRef}>
                  <div className="fld">
                    <label>Status</label>
                    <input
                      className={`input ${statusClass(sequenceSteps[editingStepIndex].status)}`}
                      type="number"
                      value={sequenceSteps[editingStepIndex].status}
                      onChange={e =>
                        updateStep(editingStepIndex, { status: parseInt(e.target.value) || 200 })
                      }
                    />
                  </div>
                  <div className="fld">
                    <label>Delay (ms)</label>
                    <input
                      className="input"
                      type="number"
                      value={sequenceSteps[editingStepIndex].delay}
                      onChange={e =>
                        updateStep(editingStepIndex, { delay: parseInt(e.target.value) || 0 })
                      }
                    />
                  </div>
                  <div className="fld wide">
                    <label>Body (JSON) — step {editingStepIndex + 1}</label>
                    <JsonEditor
                      value={sequenceSteps[editingStepIndex].body}
                      onChange={v => updateStep(editingStepIndex, { body: v })}
                    />
                  </div>
                  <div className="wide" style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="btn ghost"
                      onClick={() => setEditingStepIndex(null)}
                    >
                      Close
                    </button>
                  </div>
                </div>
              )}

              <details className="details-row" open>
                <summary onClick={e => e.preventDefault()}>
                  Fallback static body
                  <span className="hint">
                    used when on-end is “reset” (served between cycles); also saved for when you switch back to Static mode
                  </span>
                </summary>
                <JsonEditor value={body} onChange={setBody} />
              </details>
            </div>
          )}

          <details className="details-row" open={matchOpen}>
            <summary onClick={e => {
              e.preventDefault()
              setMatchOpen(o => !o)
            }}>
              Match conditions
              <span className="hint">
                optional — differentiate multiple mocks for the same method + path
              </span>
            </summary>
            <div className="kv-list">
              <div>
                <div className="label">
                  Query parameters{' '}
                  <span className="text-fg-3">(one per line, key=value)</span>
                </div>
                <textarea
                  value={matchQuery}
                  onChange={e => setMatchQuery(e.target.value)}
                  spellCheck={false}
                  placeholder={'cursor=\nlimit=20'}
                />
              </div>
              <div>
                <div className="label">
                  Request headers{' '}
                  <span className="text-fg-3">(one per line, key: value)</span>
                </div>
                <textarea
                  value={matchHeaders}
                  onChange={e => setMatchHeaders(e.target.value)}
                  spellCheck={false}
                  placeholder="x-user-id: 123"
                />
              </div>
              <div>
                <div className="label">Request body (partial JSON subset)</div>
                <textarea
                  value={matchBody}
                  onChange={e => setMatchBody(e.target.value)}
                  spellCheck={false}
                  placeholder='{ "type": "credit" }'
                />
              </div>
            </div>
          </details>
        </div>

        <div className="modal-foot">
          {isEditing && (
            <button type="button" className="btn danger" onClick={handleDelete}>
              <Trash /> Delete
            </button>
          )}
          <div className="flex-1" />
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={handleSave}>
            <Check /> Save mock
          </button>
        </div>
      </div>
    </div>
  )
}
