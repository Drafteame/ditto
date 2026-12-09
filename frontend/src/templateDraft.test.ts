import { describe, expect, it } from 'vitest'
import { DEFAULT_PAYLOAD, eventChoice } from './templateDraft'

describe('eventChoice', () => {
  it('drops the untouched example payload when a saved event is picked, so the saved payload is sent', () => {
    expect(eventChoice(DEFAULT_PAYLOAD, 't1')).toEqual({ template_ref: 't1', payload: '' })
  })

  it('keeps a payload the user edited, which overrides the saved one', () => {
    expect(eventChoice('{"odds":2}', 't1')).toEqual({ template_ref: 't1' })
  })

  it('puts the example back when an empty step returns to an inline event', () => {
    expect(eventChoice('', '')).toEqual({ template_ref: '', payload: DEFAULT_PAYLOAD })
  })

  it('keeps an inline payload when switching back to inline', () => {
    expect(eventChoice('{"odds":2}', '')).toEqual({ template_ref: '' })
  })
})
