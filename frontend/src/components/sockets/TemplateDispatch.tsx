import { useEffect, useMemo, useState } from 'react'
import { useEventTemplateStore } from '../../stores/useEventTemplateStore'
import { showToast } from '../../stores/useToastStore'
import { templateVariableNames } from '../../templateDraft'
import { reportDispatch, templateDispatchError } from '../../dispatchToast'
import type { EventTemplate } from '../../types'
import { Refresh, Send } from '../icons'

/** Picks a saved event template, fills its variables and dispatches it. */
export function TemplateDispatch() {
  const templates = useEventTemplateStore(state => state.templates)
  const templatesLoading = useEventTemplateStore(state => state.loading)
  const templatesError = useEventTemplateStore(state => state.error)
  const onRefreshTemplates = useEventTemplateStore(state => state.loadTemplates)
  const onDispatchTemplate = useEventTemplateStore(state => state.dispatchTemplate)
  const [selectedTemplateId, setSelectedTemplateId] = useState('')
  const [templateVars, setTemplateVars] = useState<Record<string, string>>({})
  // Where to send it: the template's channel unless changed here.
  const [channel, setChannel] = useState('')
  const [templateDispatching, setTemplateDispatching] = useState(false)
  const [lastResolvedTemplatePayload, setLastResolvedTemplatePayload] = useState('')

  const selectedTemplate = useMemo(
    () => templates.find(template => template.id === selectedTemplateId) ?? null,
    [templates, selectedTemplateId],
  )
  const selectedTemplateVars = useMemo(() => selectedTemplate ? templateVariableNames(selectedTemplate) : [], [selectedTemplate])

  function selectTemplate(template: EventTemplate) {
    setSelectedTemplateId(template.id)
    setChannel(template.channel)
    setLastResolvedTemplatePayload('')
    setTemplateVars(current => {
      const defaults = new Map(template.variables?.map(variable => [variable.name, variable.default ?? '']))
      return Object.fromEntries(templateVariableNames(template).map(name => [name, current[name] ?? defaults.get(name) ?? '']))
    })
  }

  // "Send" on a template that needs values selects it here.
  useEffect(() => useEventTemplateStore.subscribe(state => {
    const template = state.templates.find(item => item.id === state.requestedTemplateId)
    if (!template) return
    selectTemplate(template)
    state.requestTemplate(null)
  }), [])

  async function handleTemplateDispatch() {
    if (!selectedTemplate) return
    setTemplateDispatching(true)
    try {
      const vars: Record<string, string> = {}
      selectedTemplateVars.forEach(name => {
        const value = templateVars[name] ?? ''
        if (value !== '') vars[name] = value
      })
      const to = channel.trim() || selectedTemplate.channel
      const result = await onDispatchTemplate(selectedTemplate.id, vars, to !== selectedTemplate.channel ? { channel_override: to } : {})
      setLastResolvedTemplatePayload(JSON.stringify(result.resolved_payload, null, 2))
      reportDispatch(result, to)
    } catch (err) {
      showToast(templateDispatchError(err), 'warn')
    } finally {
      setTemplateDispatching(false)
    }
  }

  return (
    <section className="socket-templates">
      <div className="socket-templates-head">
        <div className="panel-label">Saved events</div>
        <button type="button" className="btn icon ghost" onClick={onRefreshTemplates} disabled={templatesLoading} aria-label="Refresh saved events">
          <Refresh size={14} />
        </button>
      </div>
      {templatesError && <div className="socket-error">{templatesError}</div>}
      {templates.length === 0 ? (
        <div className="socket-empty compact">Saved events will appear here.</div>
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
          <label>
            <span>To channel</span>
            <input className="input" value={channel} onChange={e => setChannel(e.target.value)} placeholder={selectedTemplate.channel} />
          </label>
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
  )
}
