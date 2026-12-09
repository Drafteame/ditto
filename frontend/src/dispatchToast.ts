import { ApiError } from './api'
import { errorMessage } from './errors'
import { showToast } from './stores/useToastStore'
import type { SocketDispatchResult } from './types'

/**
 * Reports a socket dispatch. Nothing delivered is a warning, not a success:
 * either the mode blocked it (the first error says why) or no app is
 * subscribed to the channel.
 */
export function reportDispatch(result: SocketDispatchResult, channel: string) {
  const dropped = result.dropped?.length ?? 0
  const errors = result.errors ?? []
  if (result.delivered === 0) {
    showToast(errors[0] ? `Not sent: ${errors[0]}` : `Not sent: no app is subscribed to ${channel}`, 'warn')
    return
  }
  const apps = `${result.delivered} subscription${result.delivered === 1 ? '' : 's'}`
  const problems = dropped || errors.length ? ` (${dropped} dropped, ${errors.length} errors${errors[0] ? `: ${errors[0]}` : ''})` : ''
  showToast(`Sent to ${apps} on ${channel}${problems}`, dropped || errors.length ? 'warn' : undefined)
}

/** Explains a failed template dispatch, naming the variables still missing. */
export function templateDispatchError(err: unknown): string {
  const missing = err instanceof ApiError ? (err.body as { missing_variables?: string[] } | undefined)?.missing_variables : undefined
  return missing?.length ? `Fill in ${missing.join(', ')} first` : `Template dispatch failed: ${errorMessage(err)}`
}
