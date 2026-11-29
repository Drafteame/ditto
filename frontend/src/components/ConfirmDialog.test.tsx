// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { ConfirmProvider, useConfirm } from './ConfirmDialog'

afterEach(cleanup)

// Renders the provider and opens a dialog; returns the pending answer.
function openConfirm() {
  let confirm!: ReturnType<typeof useConfirm>
  function Grab() {
    confirm = useConfirm()
    return null
  }
  render(<ConfirmProvider><Grab /></ConfirmProvider>)
  let answer: boolean | undefined
  act(() => { void confirm({ message: 'Delete it?', confirmLabel: 'Delete' }).then(ok => { answer = ok }) })
  return { answer: () => answer }
}

const flush = () => act(async () => {})

it('focuses the confirm button and confirms on click', async () => {
  const dialog = openConfirm()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete' }))
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
  await flush()
  expect(dialog.answer()).toBe(true)
})

it('does not confirm when Enter is pressed on a focused Cancel', async () => {
  const dialog = openConfirm()
  const cancel = screen.getByRole('button', { name: 'Cancel' })
  cancel.focus()
  fireEvent.keyDown(cancel, { key: 'Enter' })
  await flush()
  expect(dialog.answer()).toBeUndefined()
  fireEvent.click(cancel)
  await flush()
  expect(dialog.answer()).toBe(false)
})

it('cancels on Escape and marks it handled, so the app-wide shortcut ignores it', async () => {
  const seenByApp: boolean[] = []
  const appShortcut = (e: KeyboardEvent) => seenByApp.push(e.defaultPrevented)
  window.addEventListener('keydown', appShortcut)
  try {
    const dialog = openConfirm()
    fireEvent.keyDown(screen.getByRole('button', { name: 'Delete' }), { key: 'Escape' })
    await flush()
    expect(dialog.answer()).toBe(false)
    expect(seenByApp).toEqual([true])
    expect(screen.queryByRole('dialog')).toBeNull()
  } finally {
    window.removeEventListener('keydown', appShortcut)
  }
})
