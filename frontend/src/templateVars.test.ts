import { expect, it } from 'vitest'
import { detectTemplateVariables, detectTemplateVariablesInValue, isBuiltinVariable } from './templateVars'

it('finds placeholders in nested JSON values, deduped and sorted', () => {
  const payload = { b: '{{ zeta }}', list: ['{{alpha}}', { deep: 'id-{{int:count}}-{{alpha}}' }], n: 1 }
  expect(detectTemplateVariablesInValue(payload)).toEqual(['alpha', 'count', 'zeta'])
})

it('ignores keys and malformed placeholders', () => {
  expect(detectTemplateVariablesInValue({ '{{key}}': '{{1bad}} {{ok}} {single}' })).toEqual(['ok'])
})

it('falls back to scanning the raw text while the JSON is invalid', () => {
  expect(detectTemplateVariables('{"a": "{{ticketId}}",')).toEqual(['ticketId'])
})

it('knows the variables the backend fills in itself', () => {
  expect(['now', 'now_unix', 'now_unix_ms', 'uuid'].every(isBuiltinVariable)).toBe(true)
  expect(isBuiltinVariable('ticketId')).toBe(false)
})
