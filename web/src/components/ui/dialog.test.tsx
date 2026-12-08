import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import ResponsiveDialog from './dialog'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function stubMobileLayout() {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
  const setPointerCapture = vi.fn()
  Element.prototype.setPointerCapture = setPointerCapture
  return setPointerCapture
}

describe('ResponsiveDialog drag-to-close', () => {
  it('does not capture pointers that start on the close button', () => {
    const setPointerCapture = stubMobileLayout()
    const onClose = vi.fn()
    render(
      <ResponsiveDialog open onClose={onClose} title="Judul">
        Isi
      </ResponsiveDialog>,
    )

    fireEvent.pointerDown(screen.getByLabelText('Tutup'), {
      pointerId: 7,
      clientY: 40,
    })

    expect(setPointerCapture).not.toHaveBeenCalled()
  })

  it('captures pointers that start on the non-interactive header', () => {
    const setPointerCapture = stubMobileLayout()
    const onClose = vi.fn()
    render(
      <ResponsiveDialog open onClose={onClose} title="Judul">
        Isi
      </ResponsiveDialog>,
    )

    fireEvent.pointerDown(screen.getByText('Judul'), {
      pointerId: 7,
      clientY: 40,
    })

    expect(setPointerCapture).toHaveBeenCalledWith(7)
  })
})
