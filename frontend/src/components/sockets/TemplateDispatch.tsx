import { useMemo, useState } from 'react'
import { useEventTemplateStore } from '../../stores/useEventTemplateStore'
import { showToast } from '../../stores/useToastStore'
import { detectTemplateVariablesInValue, isBuiltinVariable } from '../../templateVars'
import type { EventTemplate } from '../../types'
import { Refresh, Send } from '../icons'
import { errorMessage } from '../../errors'

/** Picks a saved event template, fills its variables and dispatches it. */
export function TemplateDispatch() {
  const templates = useEventTemplateStore(state => state.templates)
  const templatesLoading = useEventTemplateStore(state => state.loading)
  const templatesError = useEventTemplateStore(state => state.error)
  const onRefreshTemplates = useEventTemplateStore(state => state.loadTemplates)
  const onDispatchTemplate = useEventTemplateStore(state => state.dispatchTemplate)
  const [selectedTemplateId, setSelectedTemplateId] = useState('')
  const [templateVars, setTemplateVars] = useState<Record<string, string>>({})
  const [templateDispatching, setTemplateDispatching] = useState(false)
  const [lastResolvedTemplatePayload, setLastResolvedTemplatePayload] = useState('')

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
      showToast(`Template dispatch failed: ${errorMessage(err)}`, 'warn')
    } finally {
      setTemplateDispatching(false)
    }
  }

  return (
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
  )
}
