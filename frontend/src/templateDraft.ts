import type { EventSequence, EventTemplate, EventTemplateVariable } from './types'
import { detectTemplateVariablesInValue, isBuiltinVariable } from './templateVars'

const DEFAULT_TEMPLATE_PAYLOAD = `{
  "ticketId": "{{ticketId}}",
  "sentAt": "{{now}}"
}`

/** The event template editor's working copy. */
export interface TemplateDraft {
  id?: string
  name: string
  description: string
  channel: string
  adapter: string
  type_name: string
  payload: string
  variables: EventTemplateVariable[]
}

export function draftFromTemplate(template?: EventTemplate): TemplateDraft {
  return {
    id: template?.id,
    name: template?.name ?? '',
    description: template?.description ?? '',
    channel: template?.channel ?? '',
    adapter: template?.adapter ?? '',
    type_name: template?.type_name ?? '',
    payload: template ? JSON.stringify(template.payload, null, 2) : DEFAULT_TEMPLATE_PAYLOAD,
    variables: template?.variables?.length
      ? template.variables.map(variable => ({ ...variable }))
      : [{ name: 'ticketId', description: '' }],
  }
}

/** A new template from an event that was sent or seen: its channel, type and payload, no variables yet. */
export function draftFromEvent(event: { channel: string; payload: unknown; adapter?: string; type_name?: string }): TemplateDraft {
  return {
    name: '',
    description: '',
    channel: event.channel,
    adapter: event.adapter ?? '',
    type_name: event.type_name ?? '',
    payload: JSON.stringify(event.payload, null, 2),
    variables: [],
  }
}

/** The variables a dispatch of template must fill: declared or used, minus built-ins. */
export function templateVariableNames(template: EventTemplate): string[] {
  const names = new Set<string>()
  template.variables?.forEach(variable => {
    if (variable.name && !isBuiltinVariable(variable.name)) names.add(variable.name)
  })
  detectTemplateVariablesInValue(template.payload).forEach(name => {
    if (!isBuiltinVariable(name)) names.add(name)
  })
  return [...names].sort((a, b) => a.localeCompare(b))
}

/** Template variables with no default value: a dispatch must be given them. */
export function requiredTemplateVariables(template: EventTemplate): string[] {
  const defaults = new Map(template.variables?.map(variable => [variable.name, variable.default ?? '']))
  return templateVariableNames(template).filter(name => !defaults.get(name))
}

/**
 * The variables a sequence can be played with: its own vars, those used in
 * inline step payloads and those of the templates its steps use, each with
 * the default the sequence or template gives it.
 */
export function sequenceVariables(sequence: EventSequence, templates: EventTemplate[]): { name: string; default: string }[] {
  const defaults = new Map<string, string>()
  const add = (name: string, value?: unknown) => {
    if (isBuiltinVariable(name)) return
    if (!defaults.get(name)) defaults.set(name, value == null ? '' : String(value))
  }
  Object.entries(sequence.vars ?? {}).forEach(([name, value]) => add(name, value))
  for (const step of sequence.steps) {
    detectTemplateVariablesInValue(step.payload).forEach(name => add(name))
    const template = templates.find(item => item.id === step.template_ref)
    if (!template) continue
    const templateDefaults = new Map(template.variables?.map(variable => [variable.name, variable.default]))
    templateVariableNames(template).forEach(name => add(name, step.vars_override?.[name] ?? templateDefaults.get(name)))
  }
  return [...defaults].map(([name, value]) => ({ name, default: value })).sort((a, b) => a.name.localeCompare(b.name))
}

/** The example payload a new inline timeline step starts with. */
export const DEFAULT_PAYLOAD = `{
  "event": "example",
  "sentAt": "{{now}}"
}`

/**
 * Picks a timeline step's event. A step's payload overrides its saved
 * event's, so the untouched example payload is dropped when a saved event is
 * picked, and put back when the step returns to an empty inline event.
 */
export function eventChoice(payload: string, templateRef: string): { template_ref: string; payload?: string } {
  if (templateRef && payload === DEFAULT_PAYLOAD) return { template_ref: templateRef, payload: '' }
  if (!templateRef && !payload.trim()) return { template_ref: '', payload: DEFAULT_PAYLOAD }
  return { template_ref: templateRef }
}
