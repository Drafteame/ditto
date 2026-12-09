import { memo, useMemo, useState } from 'react'
import type { EventSequence, EventSequenceStep, EventTemplate } from '../types'
import { Edit, Grip, Plus, Refresh, Sequence, Trash, X } from './icons'
import { useConfirm } from './ConfirmDialog'
import { SequencePlayerView } from './SequencePlayerView'
import { showToast } from '../stores/useToastStore'
import { useShallow } from 'zustand/react/shallow'
import { useEventTemplateStore } from '../stores/useEventTemplateStore'
import { useSequenceStore, sequenceErrorMessage } from '../stores/useSequenceStore'
import { Modal } from './Modal'
import { errorMessage } from '../errors'
import { sequenceVariables } from '../templateDraft'
import { EventForm } from './EventForm'
import { JsonEditor } from './JsonEditor'

interface StepDraft {
  id?: string
  name: string
  delay_ms: number
  template_ref: string
  channel: string
  adapter: string
  type_name: string
  payload: string
  vars_override: string
}

interface SequenceDraft {
  id?: string
  name: string
  description: string
  on_end: 'loop' | 'stay' | 'reset'
  vars: string
  steps: StepDraft[]
}


const DEFAULT_PAYLOAD = `{
  "event": "example",
  "sentAt": "{{now}}"
}`

/**
 * Picks a step's event. A step's payload overrides its saved event's, so the
 * untouched example payload is dropped when a saved event is picked, and put
 * back when the step returns to an empty inline event.
 */
function eventChoice(step: StepDraft, templateRef: string): Partial<StepDraft> {
  if (templateRef && step.payload === DEFAULT_PAYLOAD) return { template_ref: templateRef, payload: '' }
  if (!templateRef && !step.payload.trim()) return { template_ref: '', payload: DEFAULT_PAYLOAD }
  return { template_ref: templateRef }
}

function draftFromSequence(sequence?: EventSequence): SequenceDraft {
  return {
    id: sequence?.id,
    name: sequence?.name ?? '',
    description: sequence?.description ?? '',
    on_end: sequence?.on_end ?? 'stay',
    vars: JSON.stringify(sequence?.vars ?? {}, null, 2),
    steps: sequence?.steps?.length
      ? sequence.steps.map(step => ({
        id: step.id,
        name: step.name ?? '',
        delay_ms: step.delay_ms ?? 0,
        template_ref: step.template_ref ?? '',
        channel: step.channel ?? '',
        adapter: step.adapter ?? '',
        type_name: step.type_name ?? '',
        payload: step.payload === undefined ? '' : JSON.stringify(step.payload, null, 2),
        vars_override: JSON.stringify(step.vars_override ?? {}, null, 2),
      }))
      : [{
        name: 'First step',
        delay_ms: 0,
        template_ref: '',
        channel: '',
        adapter: '',
        type_name: '',
        payload: DEFAULT_PAYLOAD,
        vars_override: '{}',
      }],
  }
}

export const SequencesPanel = memo(function SequencesPanel() {
  const templates = useEventTemplateStore(state => state.templates)
  const { sequences, playerStates, waitingEvents, loading, error } = useSequenceStore(useShallow(state => ({
    sequences: state.sequences,
    playerStates: state.playerStates,
    waitingEvents: state.waitingEvents,
    loading: state.loading,
    error: state.error,
  })))
  const store = useSequenceStore.getState()
  const onRefresh = store.loadSequences
  const onSave = store.saveSequence
  const onDelete = store.deleteSequence
  // Player transport errors (an unknown sequence, a conflict with its
  // current state) are shown instead of becoming unhandled rejections.
  const report = (action: string, request: Promise<unknown>): Promise<void> =>
    request.then(() => {}, err => showToast(`${action} failed: ${errorMessage(err)}`, 'warn'))
  const onPlay = (id: string, vars: Record<string, string>) => report('Play', store.playSequence(id, { vars }))
  const onPause = (id: string) => report('Pause', store.pauseSequence(id))
  const onStop = (id: string) => report('Stop', store.stopSequence(id))
  const onSeek = (id: string, step: number) => report('Seek', store.seekSequence(id, step))
  const onSpeed = (id: string, speed: number) => report('Speed change', store.setSequenceSpeed(id, speed))
  const [draft, setDraft] = useState<SequenceDraft | null>(null)
  const openPlayerId = useSequenceStore(state => state.openId)
  const setOpenPlayerId = useSequenceStore(state => state.setOpenId)
  const confirm = useConfirm()
  const selectedSequence = useMemo(
    () => sequences.find(sequence => sequence.id === openPlayerId) ?? sequences[0] ?? null,
    [openPlayerId, sequences],
  )

  async function handleDelete(sequence: EventSequence) {
    const ok = await confirm({
      title: 'Delete timeline?',
      message: <><code className="font-mono text-fg-0">{sequence.name}</code> will be removed from disk.</>,
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await onDelete(sequence.id)
      showToast('Timeline deleted')
    } catch (err) {
      showToast(`Delete failed: ${sequenceErrorMessage(err)}`, 'warn')
    }
  }

  return (
    <section className="socket-panel">
      <div className="socket-head">
        <div className="socket-title">
          <Sequence />
          <span>Timelines</span>
          <span className="socket-count">{sequences.length}</span>
        </div>
        <div className="socket-url">Saved or inline events sent one after another, with delays</div>
        <button type="button" className="btn ghost" onClick={onRefresh} disabled={loading}>
          <Refresh /> Refresh
        </button>
        <button type="button" className="btn primary" onClick={() => setDraft(draftFromSequence())}>
          <Plus /> New
        </button>
      </div>

      <div className="sequences-grid">
        <div className="template-list">
          {error && <div className="socket-error">{error}</div>}
          {sequences.length === 0 ? (
            <div className="socket-empty">No timelines yet.</div>
          ) : sequences.map(sequence => (
            <div key={sequence.id} className={`template-row ${selectedSequence?.id === sequence.id ? 'active-row' : ''}`}>
              <div className="template-main">
                <div className="template-name">{sequence.name}</div>
                <div className="template-id" title={sequence.id}>{sequence.id}</div>
                {sequence.description && <div className="template-desc">{sequence.description}</div>}
              </div>
              <div className="template-meta">
                <span>{sequence.steps.length} steps</span>
                <span>on_end: {sequence.on_end}</span>
                <span>{playerStates[sequence.id]?.status ?? 'idle'}</span>
              </div>
              <div className="template-actions">
                <button type="button" className="btn ghost" onClick={() => setOpenPlayerId(sequence.id)}>Open player</button>
                <button type="button" className="btn icon ghost" onClick={() => setDraft(draftFromSequence(sequence))} aria-label={`Edit ${sequence.name}`}>
                  <Edit size={14} />
                </button>
                <button type="button" className="btn icon ghost danger" onClick={() => handleDelete(sequence)} aria-label={`Delete ${sequence.name}`}>
                  <Trash size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>

        {selectedSequence ? (
          <SequencePlayerView
            key={selectedSequence.id}
            sequence={selectedSequence}
            variables={sequenceVariables(selectedSequence, templates)}
            state={playerStates[selectedSequence.id]}
            waitingEvent={waitingEvents[selectedSequence.id]}
            onPlay={(vars) => onPlay(selectedSequence.id, vars)}
            onPause={() => onPause(selectedSequence.id)}
            onStop={() => onStop(selectedSequence.id)}
            onSeek={(step) => onSeek(selectedSequence.id, step)}
            onSpeed={(speed) => onSpeed(selectedSequence.id, speed)}
          />
        ) : (
          <div className="sequence-player socket-empty">Create a timeline to open the player.</div>
        )}
      </div>

      {draft && (
        <SequenceEditorModal
          draft={draft}
          templates={templates}
          onClose={() => setDraft(null)}
          onSave={async (sequence) => {
            const saved = await onSave(sequence, draft.id)
            setDraft(null)
            setOpenPlayerId(saved.id)
            showToast(draft.id ? 'Timeline updated' : 'Timeline created')
          }}
        />
      )}
    </section>
  )
})

function SequenceEditorModal({
  draft,
  templates,
  onClose,
  onSave,
}: {
  draft: SequenceDraft
  templates: EventTemplate[]
  onClose: () => void
  onSave: (sequence: Partial<EventSequence>) => Promise<void>
}) {
  const [state, setState] = useState(draft)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  // The step whose event form is shown; a new sequence opens its first step.
  const [openStep, setOpenStep] = useState<number | null>(draft.id ? null : 0)

  function updateStep(index: number, patch: Partial<StepDraft>) {
    setState(current => ({
      ...current,
      steps: current.steps.map((step, i) => i === index ? { ...step, ...patch } : step),
    }))
  }

  function addStep() {
    setState(current => ({
      ...current,
      steps: [...current.steps, { name: '', delay_ms: 0, template_ref: '', channel: '', adapter: '', type_name: '', payload: DEFAULT_PAYLOAD, vars_override: '{}' }],
    }))
    setOpenStep(state.steps.length)
  }

  function removeStep(index: number) {
    setState(current => ({ ...current, steps: current.steps.filter((_, i) => i !== index) }))
    setOpenStep(null)
  }

  function moveStep(from: number, to: number) {
    if (from === to) return
    setOpenStep(null)
    setState(current => {
      const steps = [...current.steps]
      const [item] = steps.splice(from, 1)
      steps.splice(to, 0, item)
      return { ...current, steps }
    })
  }

  async function handleSave() {
    if (!state.name.trim()) {
      setError('Name is required')
      return
    }
    if (state.steps.length === 0) {
      setError('At least one step is required')
      return
    }
    let vars: Record<string, unknown>
    try {
      vars = JSON.parse(state.vars || '{}')
    } catch (err) {
      setError(`Invalid variables JSON: ${errorMessage(err)}`)
      return
    }
    if (!isPlainObject(vars)) {
      setError('Variables must be a JSON object')
      return
    }
    const steps: EventSequenceStep[] = []
    for (const [index, step] of state.steps.entries()) {
      let payload: unknown | undefined
      let varsOverride: Record<string, unknown>
      try {
        payload = step.payload.trim() ? JSON.parse(step.payload) : undefined
      } catch (err) {
        setError(`Step ${index + 1} payload JSON: ${errorMessage(err)}`)
        return
      }
      try {
        varsOverride = JSON.parse(step.vars_override || '{}')
      } catch (err) {
        setError(`Step ${index + 1} vars JSON: ${errorMessage(err)}`)
        return
      }
      if (!isPlainObject(varsOverride)) {
        setError(`Step ${index + 1} vars must be a JSON object`)
        return
      }
      if (!step.template_ref && (!step.channel.trim() || payload === undefined)) {
        setError(`Step ${index + 1} needs a saved event, or a channel and payload`)
        return
      }
      steps.push({
        id: step.id ?? '',
        name: step.name.trim() || undefined,
        delay_ms: Math.max(0, Number(step.delay_ms) || 0),
        template_ref: step.template_ref || undefined,
        channel: step.channel.trim() || undefined,
        adapter: step.adapter,
        type_name: step.type_name || undefined,
        payload,
        vars_override: varsOverride,
      })
    }
    setSaving(true)
    setError('')
    try {
      await onSave({
        name: state.name.trim(),
        description: state.description.trim() || undefined,
        on_end: state.on_end,
        vars,
        steps,
      })
    } catch (err) {
      showToast(`Save failed: ${errorMessage(err)}`, 'warn')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal label={draft.id ? 'Edit timeline' : 'New timeline'} onClose={onClose} className="sequence-modal">
        <div className="modal-head">
          <div>
            <h2>{draft.id ? 'Edit timeline' : 'New timeline'}</h2>
            <div className="sub">{draft.id ?? 'Stored in sequences/'}</div>
          </div>
          <button type="button" className="btn icon ghost ml-auto" onClick={onClose} aria-label="Close">
            <X />
          </button>
        </div>
        <div className="modal-body sequence-editor">
          <div className="template-form-grid">
            <label><span>Name</span><input className="input" value={state.name} onChange={e => setState({ ...state, name: e.target.value })} /></label>
            <label><span>On end</span><select className="select" value={state.on_end} onChange={e => setState({ ...state, on_end: e.target.value as SequenceDraft['on_end'] })}><option value="stay">Stay</option><option value="reset">Reset</option><option value="loop">Loop</option></select></label>
          </div>
          <label className="template-description"><span>Description</span><input className="input" value={state.description} onChange={e => setState({ ...state, description: e.target.value })} /></label>
          <div className="socket-json-label compact-json">
            <label htmlFor="sequence-vars">Variables (shared by every step)</label>
            <JsonEditor id="sequence-vars" value={state.vars} onChange={vars => setState({ ...state, vars })} />
          </div>
          <div className="template-vars-head">
            <div className="panel-label">Steps</div>
            <button type="button" className="btn ghost" onClick={addStep}><Plus /> Add step</button>
          </div>
          <div className="sequence-step-list">
            {state.steps.map((step, index) => {
              const template = templates.find(item => item.id === step.template_ref)
              const open = openStep === index
              return (
                <div
                  key={`${step.id || 'new'}-${index}`}
                  className={`sequence-step${open ? ' open' : ''}`}
                  draggable={!open}
                  onDragStart={() => setDragIndex(index)}
                  onDragOver={e => e.preventDefault()}
                  onDrop={() => { if (dragIndex !== null) moveStep(dragIndex, index); setDragIndex(null) }}
                >
                  <div className="sequence-step-head">
                    <Grip className="drag-grip" />
                    <div className="step-index">{index + 1}</div>
                    <input className="input" value={step.name} onChange={e => updateStep(index, { name: e.target.value })} placeholder="Step name" aria-label={`Step ${index + 1} name`} />
                    <label className="step-delay" title="Wait before sending, in milliseconds">
                      <input className="input" type="number" min="0" value={step.delay_ms} onChange={e => updateStep(index, { delay_ms: Number(e.target.value) })} aria-label={`Step ${index + 1} delay in ms`} />
                      <span>ms</span>
                    </label>
                    <select className="select" value={step.template_ref} onChange={e => updateStep(index, eventChoice(step, e.target.value))} aria-label={`Step ${index + 1} event`}>
                      <option value="">Inline event</option>
                      {templates.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                    <span className="step-summary" title={step.channel || template?.channel}>{step.channel || template?.channel || 'no channel yet'}</span>
                    <button type="button" className="btn ghost" onClick={() => setOpenStep(open ? null : index)} aria-expanded={open}>
                      {open ? 'Done' : 'Edit event'}
                    </button>
                    <button type="button" className="btn icon ghost danger" onClick={() => removeStep(index)} aria-label={`Remove step ${index + 1}`}><Trash size={14} /></button>
                  </div>
                  {open && (
                    <div className="sequence-step-body">
                      <EventForm
                        value={step}
                        onChange={patch => updateStep(index, patch)}
                        inheritLabel={template ? 'From saved event' : undefined}
                      />
                      <div className="socket-json-label compact-json">
                        <label htmlFor={`step-${index}-vars`}>Variables for this step</label>
                        <JsonEditor id={`step-${index}-vars`} value={step.vars_override} onChange={vars_override => updateStep(index, { vars_override })} />
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
          {error && <div className="socket-error">{error}</div>}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
    </Modal>
  )
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
