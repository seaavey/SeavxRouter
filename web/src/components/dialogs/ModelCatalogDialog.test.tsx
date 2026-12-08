import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import ModelCatalogDialog from './ModelCatalogDialog'
import type { ModelItem } from '@/lib/apiTypes'

afterEach(() => cleanup())

const catalog: ModelItem[] = [
  { id: 'gemini-flash', object: 'model', created: 0, owned_by: 'antigravity' },
  { id: 'gemini-pro', object: 'model', created: 0, owned_by: 'antigravity' },
  { id: 'codex/gpt-5', object: 'model', created: 0, owned_by: 'codex' },
  { id: 'groq/llama-3.3', object: 'model', created: 0, owned_by: 'groq' },
  { id: 'combo/fast', object: 'model', created: 0, owned_by: 'seavx' },
]

function renderCatalog(selected: string[] = []) {
  const onClose = vi.fn()
  const onConfirm = vi.fn()
  render(
    <ModelCatalogDialog
      models={catalog}
      selected={selected}
      onClose={onClose}
      onConfirm={onConfirm}
    />,
  )
  return { onClose, onConfirm }
}

describe('ModelCatalogDialog', () => {
  it('groups models by provider and hides combo entries', () => {
    renderCatalog()

    expect(screen.getByText('antigravity')).toBeTruthy()
    expect(screen.getByText('codex')).toBeTruthy()
    expect(screen.getByText('groq')).toBeTruthy()
    expect(screen.getByText('codex/gpt-5')).toBeTruthy()
    expect(screen.queryByText('combo/fast')).toBeNull()
  })

  it('shows already selected models as locked and checked', () => {
    renderCatalog(['gemini-flash'])

    const checkbox = screen.getByRole('checkbox', {
      name: 'gemini-flash',
    }) as HTMLInputElement
    expect(checkbox.checked).toBe(true)
    expect(checkbox.disabled).toBe(true)
    expect(screen.getByText('Sudah dipilih')).toBeTruthy()
  })

  it('filters by provider name as well as model id', () => {
    renderCatalog()

    fireEvent.change(screen.getByLabelText('Cari model'), {
      target: { value: 'groq' },
    })

    expect(screen.getByText('groq/llama-3.3')).toBeTruthy()
    expect(screen.queryByText('gemini-flash')).toBeNull()
  })

  it('confirms checked models in the order they were checked', async () => {
    const { onConfirm } = renderCatalog()

    fireEvent.click(screen.getByRole('checkbox', { name: 'codex/gpt-5' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'gemini-pro' }))
    fireEvent.click(screen.getByText('Tambah 2 model'))

    // The dialog plays its exit animation before reporting the confirm.
    await vi.waitFor(() => {
      expect(onConfirm).toHaveBeenCalledWith(['codex/gpt-5', 'gemini-pro'])
    })
  })

  it('keeps the confirm button disabled with nothing checked', () => {
    renderCatalog()

    const confirm = screen.getByText('Tambah model') as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
  })

  it('renders only the first rows of a huge group until it is expanded', () => {
    const many: ModelItem[] = Array.from({ length: 80 }, (_, i) => ({
      id: `m-${i}`,
      object: 'model',
      created: 0,
      owned_by: 'respan',
    }))
    render(
      <ModelCatalogDialog
        models={many}
        selected={[]}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
    )

    expect(screen.getByText('m-29')).toBeTruthy()
    expect(screen.queryByText('m-30')).toBeNull()

    fireEvent.click(screen.getByText('Tampilkan 50 lagi · 50 tersisa'))

    expect(screen.getByText('m-79')).toBeTruthy()
  })
})
