import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import ResponsiveDialog from './dialog'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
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
      <ResponsiveDialog open onClose={onClose} title="Title">
        Content
      </ResponsiveDialog>,
    )

    fireEvent.pointerDown(screen.getByLabelText('Close'), {
      pointerId: 7,
      clientY: 40,
    })

    expect(setPointerCapture).not.toHaveBeenCalled()
  })

  it('captures pointers that start on the non-interactive header', () => {
    const setPointerCapture = stubMobileLayout()
    const onClose = vi.fn()
    render(
      <ResponsiveDialog open onClose={onClose} title="Title">
        Content
      </ResponsiveDialog>,
    )

    fireEvent.pointerDown(screen.getByText('Title'), {
      pointerId: 7,
      clientY: 40,
    })

    expect(setPointerCapture).toHaveBeenCalledWith(7)
  })
})

describe('ResponsiveDialog exit animation', () => {
  it('defers onClose until the exit animation finishes', () => {
    stubMobileLayout()
    vi.useFakeTimers()
    const onClose = vi.fn()
    const { container } = render(
      <ResponsiveDialog open onClose={onClose} title="Title">
        Content
      </ResponsiveDialog>,
    )

    fireEvent.click(screen.getByLabelText('Close'))

    expect(onClose).not.toHaveBeenCalled()
    expect(container.querySelector('[role="dialog"]')).toBeTruthy()

    act(() => {
      vi.advanceTimersByTime(220)
    })
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[role="dialog"]')).toBeNull()
  })

  it('keeps a controlled dialog mounted through its exit, then fires onClosed', () => {
    stubMobileLayout()
    vi.useFakeTimers()
    const onClose = vi.fn()
    const onClosed = vi.fn()
    const { container, rerender } = render(
      <ResponsiveDialog open onClose={onClose} onClosed={onClosed} title="Title">
        Content
      </ResponsiveDialog>,
    )

    rerender(
      <ResponsiveDialog open={false} onClose={onClose} onClosed={onClosed} title="Title">
        Content
      </ResponsiveDialog>,
    )

    expect(container.querySelector('[role="dialog"]')).toBeTruthy()
    expect(onClosed).not.toHaveBeenCalled()

    act(() => {
      vi.advanceTimersByTime(220)
    })
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    expect(onClosed).toHaveBeenCalledTimes(1)
    // The parent already knows it closed the dialog; onClose stays silent.
    expect(onClose).not.toHaveBeenCalled()
  })

  it('continues a drag-to-close from the release offset', () => {
    stubMobileLayout()
    vi.useFakeTimers()
    const onClose = vi.fn()
    const { container } = render(
      <ResponsiveDialog open onClose={onClose} title="Title">
        Content
      </ResponsiveDialog>,
    )
    const panel = container.querySelector('[role="dialog"]') as HTMLElement
    const header = screen.getByText('Title')

    fireEvent.pointerDown(header, { pointerId: 7, clientY: 40 })
    fireEvent.pointerMove(header, { pointerId: 7, clientY: 200 })
    fireEvent.pointerUp(header, { pointerId: 7, clientY: 200 })

    expect(onClose).not.toHaveBeenCalled()
    expect(panel.className).toContain('animate-drawer-out')
    expect(panel.getAttribute('style')).toContain('--dlg-exit-from: 160px')

    act(() => {
      vi.advanceTimersByTime(220)
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes immediately when the user prefers reduced motion', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    )
    const onClose = vi.fn()
    render(
      <ResponsiveDialog open onClose={onClose} title="Title">
        Content
      </ResponsiveDialog>,
    )

    fireEvent.click(screen.getByLabelText('Close'))

    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
