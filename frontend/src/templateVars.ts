// {{name}} placeholders in event template payloads. The pattern matches
// eventtemplate.templateVariablePattern in the Go backend, including the
// optional type prefix ({{int:count}}).

export function detectTemplateVariables(payloadText: string): string[] {
  try {
    return detectTemplateVariablesInValue(JSON.parse(payloadText))
  } catch {
    return detectTemplateVariablesInString(payloadText)
  }
}

export function detectTemplateVariablesInValue(value: unknown): string[] {
  const names = new Set<string>()
  const visit = (current: unknown) => {
    if (typeof current === 'string') {
      detectTemplateVariablesInString(current).forEach(name => names.add(name))
      return
    }
    if (Array.isArray(current)) {
      current.forEach(visit)
      return
    }
    if (current && typeof current === 'object') {
      Object.values(current as Record<string, unknown>).forEach(visit)
    }
  }
  visit(value)
  return [...names].sort((a, b) => a.localeCompare(b))
}

function detectTemplateVariablesInString(payloadText: string): string[] {
  const names = new Set<string>()
  const re = /\{\{\s*(?:(?:\w+):)?([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g
  let match: RegExpExecArray | null
  while ((match = re.exec(payloadText)) !== null) {
    names.add(match[1])
  }
  return [...names].sort((a, b) => a.localeCompare(b))
}

export function isBuiltinVariable(name: string): boolean {
  return name === 'now' || name === 'now_unix' || name === 'now_unix_ms' || name === 'uuid'
}
