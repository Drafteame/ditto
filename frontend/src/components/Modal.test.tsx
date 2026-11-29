// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { Modal } from './Modal'

afterEach(cleanup)

it('closes only the top modal on Escape', () => {
  const closeOuter = vi.fn()
  const closeInner = vi.fn()
  render(
    <>
      <Modal label="Outer" onClose={closeOuter}><button>outer</button></Modal>
      <Modal label="Inner" onClose={closeInner}><button>inner</button></Modal>
    </>,
  )
  fireEvent.keyDown(screen.getByText('inner'), { key: 'Escape' })
  expect(closeInner).toHaveBeenCalledTimes(1)
  expect(closeOuter).not.toHaveBeenCalled()
})

it('leaves Escape to a child that stops it, such as a find bar', () => {
  const onClose = vi.fn()
  render(
    <Modal label="Editor" onClose={onClose}>
      <input aria-label="Find" onKeyDown={e => { if (e.key === 'Escape') e.stopPropagation() }} />
    </Modal>,
  )
  fireEvent.keyDown(screen.getByLabelText('Find'), { key: 'Escape' })
  expect(onClose).not.toHaveBeenCalled()
})

it('closes on a click on the scrim but not inside the panel', () => {
  const onClose = vi.fn()
  render(<Modal label="Panel" onClose={onClose}><button>inside</button></Modal>)
  fireEvent.mouseDown(screen.getByText('inside'))
  expect(onClose).not.toHaveBeenCalled()
  fireEvent.mouseDown(screen.getByRole('dialog').parentElement!)
  expect(onClose).toHaveBeenCalledTimes(1)
})

it('focuses inside, wraps Tab at the ends, and gives focus back on close', () => {
  function Harness() {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button onClick={() => setOpen(true)}>open</button>
        {open && (
          <Modal label="Form" onClose={() => setOpen(false)}>
            <button>first</button>
            <button>last</button>
          </Modal>
        )}
      </>
    )
  }
  render(<Harness />)
  const opener = screen.getByText('open')
  opener.focus()
  fireEvent.click(opener)
  expect(document.activeElement).toBe(screen.getByText('first'))

  screen.getByText('last').focus()
  fireEvent.keyDown(document.activeElement!, { key: 'Tab' })
  expect(document.activeElement).toBe(screen.getByText('first'))
  fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true })
  expect(document.activeElement).toBe(screen.getByText('last'))

  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(opener)
})

it('gives focus back to the opener even when a child takes it with autoFocus', () => {
  function Harness() {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button onClick={() => setOpen(true)}>open</button>
        {open && (
          <Modal label="Confirm" onClose={() => setOpen(false)}>
            <button autoFocus>confirm</button>
          </Modal>
        )}
      </>
    )
  }
  render(<Harness />)
  const opener = screen.getByText('open')
  opener.focus()
  fireEvent.click(opener)
  expect(document.activeElement).toBe(screen.getByText('confirm'))
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(document.activeElement).toBe(opener)
})
