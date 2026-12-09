import { beforeEach, describe, expect, it } from 'vitest'
import { reportDispatch } from './dispatchToast'
import { useToastStore } from './stores/useToastStore'

const lastToast = () => useToastStore.getState().toasts.slice(-1)[0]

describe('reportDispatch', () => {
  beforeEach(() => useToastStore.setState({ toasts: [] }))

  it('warns when no app received the event', () => {
    reportDispatch({ delivered: 0 }, '/odds/1')
    expect(lastToast()).toMatchObject({ message: 'Not sent: no app is subscribed to /odds/1', kind: 'warn' })
  })

  it('shows why a blocked dispatch was not sent', () => {
    reportDispatch({ delivered: 0, errors: ['channel mode live suppressed local dispatch'] }, '/odds/1')
    expect(lastToast()?.message).toBe('Not sent: channel mode live suppressed local dispatch')
  })

  it('counts deliveries', () => {
    reportDispatch({ delivered: 2 }, '/odds/1')
    expect(lastToast()?.message).toBe('Sent to 2 subscriptions on /odds/1')
  })
})
