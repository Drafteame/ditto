import { Fragment, useId, useState, useEffect, useCallback, useRef } from 'react'
import { draftToMock, makeDefaultStep } from '../mockDraft'
import type { MockEditorState, SequenceStepDraft } from '../mockDraft'
import * as api from '../api'
import { statusClass } from '../status'
import { Check, ChevronRight, Plus, Refresh, Trash, X } from './icons'
import { useConfirm } from './ConfirmDialog'
import { JsonEditor } from './JsonEditor'
import { showToast } from '../stores/useToastStore'
import { Modal } from './Modal'
import { errorMessage } from '../errors'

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
}

export function MockEditorModal({
  state: initial,
  onClose,
  onSaved,
}: MockEditorModalProps) {
  const [draft, setDraft] = useState<MockEditorState>(initial)
  const uid = useId()
  const fid = (name: string) => `${uid}-${name}`
  const update = useCallback((patch: Partial<MockEditorState>) => setDraft(d => ({ ...d, ...patch })), [])
  const {
    method, path, status, delay, body, responseHeaders, matchQuery, matchHeaders, matchBody, matchOpen,
    responseMode, sequenceSteps, sequenceOnEnd, sequenceCurrentStep,
  } = draft
  const [editingStepIndex, setEditingStepIndex] = useState<number | null>(null)
  const stepEditorRef = useRef<HTMLDivElement | null>(null)
  const confirm = useConfirm()

  useEffect(() => {
    if (editingStepIndex !== null) {
      stepEditorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }, [editingStepIndex])

  const switchToSequence = useCallback(() => {
    // Seed with a step built from the current static body so the user
    // doesn't start from empty.
    setDraft(d => ({
      ...d,
      responseMode: 'sequence',
      sequenceSteps: d.sequenceSteps.length > 0 ? d.sequenceSteps : [makeDefaultStep(d.status || 200, d.body || '{}')],
    }))
  }, [])

  const handleSave = useCallback(async () => {
    const parsed = draftToMock(draft)
    if ('error' in parsed) {
      showToast(parsed.error, 'warn')
      return
    }

    try {
      const result = await api.saveMock(
        parsed.mock,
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
      showToast(`Failed to save mock: ${errorMessage(err)}`, 'warn')
    }
  }, [draft, initial.editingId, onClose, onSaved])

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
      showToast(`Failed to delete mock: ${errorMessage(err)}`, 'warn')
    }
  }, [initial.editingId, method, path, confirm, onClose, onSaved])

  const handleResetCounter = useCallback(async () => {
    if (initial.editingId === null) return
    try {
      await api.resetSequence(initial.editingId)
      update({ sequenceCurrentStep: 0 })
      // Reload the mock list too, so the sidebar's step badge shows the
      // reset; the open draft is local state and is not affected.
      onSaved()
      showToast('Sequence counter reset')
    } catch (err) {
      showToast(`Failed to reset counter: ${errorMessage(err)}`, 'warn')
    }
  }, [initial.editingId, update, onSaved])

  const addStep = useCallback(() => {
    const base = sequenceSteps.length > 0 ? sequenceSteps[sequenceSteps.length - 1] : { status: status || 200, body: '{}', delay: 0 }
    update({ sequenceSteps: [...sequenceSteps, { status: base.status || 200, body: base.body || '{}', delay: 0 }] })
    setEditingStepIndex(sequenceSteps.length)
  }, [sequenceSteps, status, update])

  const updateStep = useCallback((index: number, patch: Partial<SequenceStepDraft>) => {
    setDraft(d => ({ ...d, sequenceSteps: d.sequenceSteps.map((s, i) => (i === index ? { ...s, ...patch } : s)) }))
  }, [])

  const removeStep = useCallback((index: number) => {
    setDraft(d => ({ ...d, sequenceSteps: d.sequenceSteps.filter((_, i) => i !== index) }))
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
    <Modal label={isEditing ? 'Edit mock' : 'Save as mock'} onClose={onClose}>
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
              <label htmlFor={fid('method')}>Method</label>
              <select id={fid('method')} className="select" value={method} onChange={e => update({ method: e.target.value })}>
                {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(m => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </div>
            <div className="fld">
              <label htmlFor={fid('path')}>Path</label>
              <input id={fid('path')}
                className="input"
                value={path}
                onChange={e => update({ path: e.target.value })}
                placeholder="/tickets-bff/tkt_*"
              />
            </div>
            <div className="fld">
              <label htmlFor={fid('status')}>Status</label>
              <input id={fid('status')}
                className={`input ${statusClass(status)}`}
                type="number"
                value={status}
                onChange={e => update({ status: parseInt(e.target.value) || 200 })}
              />
            </div>
            <div className="fld">
              <label htmlFor={fid('delay')}>Delay (ms)</label>
              <input id={fid('delay')}
                className="input"
                type="number"
                value={delay}
                onChange={e => update({ delay: parseInt(e.target.value) || 0 })}
              />
            </div>
          </div>

          <div className="fld">
            <label id={fid('mode')}>Response mode</label>
            <div className="seg" role="group" aria-labelledby={fid('mode')}>
              <button
                type="button"
                aria-pressed={responseMode === 'static'}
                className={responseMode === 'static' ? 'active' : ''}
                onClick={() => update({ responseMode: 'static' })}
              >
                Static
              </button>
              <button
                type="button"
                aria-pressed={responseMode === 'sequence'}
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
                <label htmlFor={fid('body')}>Response body (JSON)</label>
                <JsonEditor id={fid('body')} value={body} onChange={value => update({ body: value })} />
              </div>
              <div className="fld">
                <label htmlFor={fid('response-headers')}>Response headers <span className="text-fg-3">(one per line, key: value)</span></label>
                <textarea id={fid('response-headers')} className="input" rows={3} value={responseHeaders} onChange={e => update({ responseHeaders: e.target.value })} spellCheck={false} />
              </div>
            </>
          ) : (
            <div className="seq-editor">
              <div className="seq-editor-head">
                <div className="seg">
                  <button
                    type="button"
                    className={sequenceOnEnd === 'loop' ? 'active' : ''}
                    onClick={() => update({ sequenceOnEnd: 'loop' })}
                  >
                    Loop
                  </button>
                  <button
                    type="button"
                    className={sequenceOnEnd === 'stay' ? 'active' : ''}
                    onClick={() => update({ sequenceOnEnd: 'stay' })}
                  >
                    Stay on last
                  </button>
                  <button
                    type="button"
                    className={sequenceOnEnd === 'reset' ? 'active' : ''}
                    onClick={() => update({ sequenceOnEnd: 'reset' })}
                  >
                    Reset
                  </button>
                  <button
                    type="button"
                    className={sequenceOnEnd === 'proxy' ? 'active' : ''}
                    onClick={() => update({ sequenceOnEnd: 'proxy' })}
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
                    <label htmlFor={fid('step-status')}>Status</label>
                    <input id={fid('step-status')}
                      className={`input ${statusClass(sequenceSteps[editingStepIndex].status)}`}
                      type="number"
                      value={sequenceSteps[editingStepIndex].status}
                      onChange={e =>
                        updateStep(editingStepIndex, { status: parseInt(e.target.value) || 200 })
                      }
                    />
                  </div>
                  <div className="fld">
                    <label htmlFor={fid('step-delay')}>Delay (ms)</label>
                    <input id={fid('step-delay')}
                      className="input"
                      type="number"
                      value={sequenceSteps[editingStepIndex].delay}
                      onChange={e =>
                        updateStep(editingStepIndex, { delay: parseInt(e.target.value) || 0 })
                      }
                    />
                  </div>
                  <div className="fld wide">
                    <label htmlFor={fid('step-body')}>Body (JSON) — step {editingStepIndex + 1}</label>
                    <JsonEditor id={fid('step-body')}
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
                <JsonEditor value={body} onChange={value => update({ body: value })} />
              </details>
            </div>
          )}

          <details className="details-row" open={matchOpen}>
            <summary onClick={e => {
              e.preventDefault()
              update({ matchOpen: !matchOpen })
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
                  onChange={e => update({ matchQuery: e.target.value })}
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
                  onChange={e => update({ matchHeaders: e.target.value })}
                  spellCheck={false}
                  placeholder="x-user-id: 123"
                />
              </div>
              <div>
                <div className="label">Request body (partial JSON subset)</div>
                <textarea
                  value={matchBody}
                  onChange={e => update({ matchBody: e.target.value })}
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
    </Modal>
  )
}
