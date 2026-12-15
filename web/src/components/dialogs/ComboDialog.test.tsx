import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from '@/contexts/ThemeProvider'
import { SonnerProvider } from '@/contexts/SonnerProvider'
import ComboDialog from './ComboDialog'
import type { ModelItem } from '@/lib/apiTypes'

afterEach(() => cleanup())

const catalog: ModelItem[] = [
  { id: 'a/one', object: 'model', created: 0, owned_by: 'antigravity' },
  { id: 'codex/gpt-5', object: 'model', created: 0, owned_by: 'codex' },
]

function renderComboDialog() {
  const onClose = vi.fn()
  const onSaved = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ThemeProvider>
        <SonnerProvider>
          <ComboDialog
            initial={{ name: 'coding', models: ['a/one'] }}
            models={catalog}
            onClose={onClose}
            onSaved={onSaved}
          />
        </SonnerProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  )
  fireEvent.click(screen.getByText('Select from catalog'))
  return { onClose, onSaved }
}

describe('ComboDialog catalog dialog', () => {
  it('adds confirmed catalog models as chips in the combo dialog', async () => {
    renderComboDialog()

    fireEvent.click(screen.getByRole('checkbox', { name: 'codex/gpt-5' }))
    fireEvent.click(screen.getByText('Add 1 model'))

    // The catalog plays its exit animation before reporting the confirm.
    await vi.waitFor(() => {
      expect(screen.queryByText('Select models')).toBeNull()
    })
    expect(screen.getByText('codex/gpt-5')).toBeTruthy()
  })

  it('closes only the catalog dialog on Escape', async () => {
    const { onClose } = renderComboDialog()

    fireEvent.keyDown(document, { key: 'Escape' })

    await vi.waitFor(() => {
      expect(screen.queryByText('Select models')).toBeNull()
    })
    expect(screen.getByText('Edit combo coding')).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
  })
})
