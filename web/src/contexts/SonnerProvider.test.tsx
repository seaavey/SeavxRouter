import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SonnerProvider } from './SonnerProvider'
import { ThemeProvider } from './ThemeProvider'
import useSonner from '@/hooks/useSonner'

function SonnerProbe() {
  const { toast } = useSonner()
  return (
    <div>
      <button onClick={() => toast.success('Saved!')}>notify-success</button>
      <button onClick={() => toast.error('Failed!')}>notify-error</button>
    </div>
  )
}

function renderWithProviders() {
  return render(
    <ThemeProvider>
      <SonnerProvider>
        <SonnerProbe />
      </SonnerProvider>
    </ThemeProvider>,
  )
}

describe('SonnerProvider + useSonner', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('mounts the toaster and renders success/error toasts', async () => {
    renderWithProviders()

    fireEvent.click(screen.getByRole('button', { name: 'notify-success' }))
    expect(await screen.findByText('Saved!')).toBeTruthy()
    expect(document.querySelector('[data-sonner-toaster]')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'notify-error' }))
    expect(await screen.findByText('Failed!')).toBeTruthy()
  })

  it('throws when useSonner is used outside SonnerProvider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<SonnerProbe />)).toThrow(/SonnerProvider/)
  })
})
