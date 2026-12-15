import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import ComboRow from './ComboRow'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function renderRow(
  overrides: {
    expanded?: boolean
    dirty?: boolean
    stats?: Array<{
      combo: string
      member: string
      attempts: number
      successes: number
      failures: number
      skipped: number
      last_error?: string
    }>
  } = {},
) {
  const handlers = {
    onToggle: vi.fn(),
    onMove: vi.fn(),
    onReorder: vi.fn(),
    onSave: vi.fn(),
    onDiscard: vi.fn(),
    onEdit: vi.fn(),
    onDelete: vi.fn(),
  }
  const row = (expanded: boolean) => (
    <ul>
      <ComboRow
        name="coding"
        order={['a/one', 'b/two', 'c/three']}
        stats={overrides.stats}
        dirty={overrides.dirty ?? false}
        saving={false}
        expanded={expanded}
        {...handlers}
      />
    </ul>
  )
  const { rerender } = render(row(overrides.expanded ?? false))
  return {
    ...handlers,
    rerenderWithExpanded: (expanded: boolean) => rerender(row(expanded)),
  }
}

describe('ComboRow', () => {
  it('shows a single preview row while collapsed', () => {
    renderRow()

    expect(screen.getByText('coding')).toBeTruthy()
    expect(screen.getByText('3 models')).toBeTruthy()
    expect(screen.getByText('a/one → b/two · +1')).toBeTruthy()
    expect(screen.queryByText('Fallback priority')).toBeNull()
    expect(screen.queryByLabelText(/Drag to reorder/)).toBeNull()

    const toggle = screen.getByLabelText('Open combo coding')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    // The parent owns the state, so the row only reports the toggle.
    expect(screen.getByLabelText('Open combo coding')).toBeTruthy()
  })

  it('reports toggle, edit, and delete from the icon buttons', () => {
    const handlers = renderRow()

    fireEvent.click(screen.getByLabelText('Open combo coding'))
    expect(handlers.onToggle).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByLabelText('Edit combo coding'))
    expect(handlers.onEdit).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByLabelText('Delete combo coding'))
    expect(handlers.onDelete).toHaveBeenCalledTimes(1)
  })

  it('shows draggable members with move arrows while expanded', () => {
    const handlers = renderRow({ expanded: true })

    expect(screen.getByText('Fallback priority')).toBeTruthy()
    expect(screen.getByText('a/one')).toBeTruthy()
    expect(screen.getByText('c/three')).toBeTruthy()
    expect(
      screen.getAllByLabelText(/Drag to reorder/),
    ).toHaveLength(3)

    fireEvent.click(screen.getByLabelText('Lower priority of b/two'))
    expect(handlers.onMove).toHaveBeenCalledWith(1, 1)

    const firstUp = screen.getByLabelText('Raise priority of a/one') as HTMLButtonElement
    expect(firstUp.disabled).toBe(true)
  })

  it('shows save and discard only for an unsaved order', () => {
    const handlers = renderRow({ expanded: true, dirty: true })

    expect(screen.getByText('Unsaved')).toBeTruthy()
    fireEvent.click(screen.getByText('Save order'))
    expect(handlers.onSave).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByText(/Cancel/))
    expect(handlers.onDiscard).toHaveBeenCalledTimes(1)
  })

  it('shows per-member outcomes on the member row, plus orphan stats', () => {
    renderRow({
      expanded: true,
      stats: [
        {
          combo: 'coding',
          member: 'a/one',
          attempts: 3,
          successes: 2,
          failures: 1,
          skipped: 0,
          last_error: 'upstream timeout',
        },
        {
          combo: 'coding',
          member: 'old/model',
          attempts: 1,
          successes: 0,
          failures: 1,
          skipped: 2,
        },
      ],
    })

    // The member's own counters ride on its row, with the last error
    // under the model name instead of a second duplicated list.
    expect(screen.getByText(/2 succeeded/)).toBeTruthy()
    expect(screen.getByText('upstream timeout')).toBeTruthy()
    // Stats for a model no longer in the combo stay visible as one line.
    expect(screen.getByText('old/model')).toBeTruthy()
    expect(screen.getByText(/2 skipped/)).toBeTruthy()
  })

  it('keeps the expanded region mounted through its collapse animation', () => {
    vi.useFakeTimers()
    const { rerenderWithExpanded } = renderRow({ expanded: true })
    expect(screen.getByText('Fallback priority')).toBeTruthy()

    rerenderWithExpanded(false)

    // Still mounted while the height/fade exit animation runs...
    expect(screen.getByText('Fallback priority')).toBeTruthy()
    expect(screen.getByText('Fallback priority').closest('[inert]')).toBeTruthy()

    // ...and gone once the exit tail (320ms) elapses.
    act(() => {
      vi.advanceTimersByTime(320)
    })
    expect(screen.queryByText('Fallback priority')).toBeNull()

    // Reopening mounts the region again right away.
    rerenderWithExpanded(true)
    expect(screen.getByText('Fallback priority')).toBeTruthy()
  })
})
