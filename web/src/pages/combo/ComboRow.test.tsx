import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import ComboRow from './ComboRow'

afterEach(() => cleanup())

function renderRow(overrides: { expanded?: boolean; dirty?: boolean } = {}) {
  const handlers = {
    onToggle: vi.fn(),
    onMove: vi.fn(),
    onReorder: vi.fn(),
    onSave: vi.fn(),
    onDiscard: vi.fn(),
    onEdit: vi.fn(),
    onDelete: vi.fn(),
  }
  render(
    <ul>
      <ComboRow
        name="coding"
        order={['a/one', 'b/two', 'c/three']}
        dirty={overrides.dirty ?? false}
        saving={false}
        expanded={overrides.expanded ?? false}
        {...handlers}
      />
    </ul>,
  )
  return handlers
}

describe('ComboRow', () => {
  it('shows a single preview row while collapsed', () => {
    renderRow()

    expect(screen.getByText('coding')).toBeTruthy()
    expect(screen.getByText('3 model')).toBeTruthy()
    expect(screen.getByText('a/one → b/two · +1 lagi')).toBeTruthy()
    expect(screen.queryByText('Urutan = prioritas fallback')).toBeNull()
    expect(screen.queryByLabelText(/Seret untuk mengubah urutan/)).toBeNull()

    const toggle = screen.getByLabelText('Buka combo coding')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    // The parent owns the state, so the row only reports the toggle.
    expect(screen.getByLabelText('Buka combo coding')).toBeTruthy()
  })

  it('reports toggle, edit, and delete from the icon buttons', () => {
    const handlers = renderRow()

    fireEvent.click(screen.getByLabelText('Buka combo coding'))
    expect(handlers.onToggle).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByLabelText('Edit combo coding'))
    expect(handlers.onEdit).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByLabelText('Hapus combo coding'))
    expect(handlers.onDelete).toHaveBeenCalledTimes(1)
  })

  it('shows draggable members with move arrows while expanded', () => {
    const handlers = renderRow({ expanded: true })

    expect(screen.getByText('Urutan = prioritas fallback')).toBeTruthy()
    expect(screen.getByText('a/one')).toBeTruthy()
    expect(screen.getByText('c/three')).toBeTruthy()
    expect(
      screen.getAllByLabelText(/Seret untuk mengubah urutan/),
    ).toHaveLength(3)

    fireEvent.click(screen.getByLabelText('Turunkan prioritas b/two'))
    expect(handlers.onMove).toHaveBeenCalledWith(1, 1)

    const firstUp = screen.getByLabelText('Naikkan prioritas a/one') as HTMLButtonElement
    expect(firstUp.disabled).toBe(true)
  })

  it('shows save and discard only for an unsaved order', () => {
    const handlers = renderRow({ expanded: true, dirty: true })

    expect(screen.getByText('urutan belum disimpan')).toBeTruthy()
    fireEvent.click(screen.getByText('Simpan urutan'))
    expect(handlers.onSave).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByText(/Batal/))
    expect(handlers.onDiscard).toHaveBeenCalledTimes(1)
  })
})
