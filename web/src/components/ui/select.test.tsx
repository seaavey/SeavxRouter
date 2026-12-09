import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from './select'
import { resolvePopoverRect, PANEL_MAX_WIDTH, PANEL_MIN_WIDTH } from './popover'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('resolvePopoverRect', () => {
  const viewport = { width: 1200, height: 800 }

  it('opens below the trigger when there is room', () => {
    const rect = resolvePopoverRect(new DOMRect(100, 100, 200, 24), viewport)
    expect(rect.placement).toBe('bottom')
    expect(rect.top).toBe(100 + 24 + 4)
    expect(rect.left).toBe(100)
    expect(rect.width).toBe(200)
  })

  it('grows narrow triggers to the minimum readable width', () => {
    expect(resolvePopoverRect(new DOMRect(100, 100, 40, 24), viewport).width).toBe(
      PANEL_MIN_WIDTH,
    )
    expect(
      resolvePopoverRect(new DOMRect(100, 100, 900, 24), viewport).width,
    ).toBe(PANEL_MAX_WIDTH)
  })

  it('flips above the trigger near the bottom edge', () => {
    const rect = resolvePopoverRect(new DOMRect(100, 770, 120, 24), viewport)
    expect(rect.placement).toBe('top')
    expect(rect.bottom).toBe(800 - 770 + 4)
  })

  it('clamps the panel inside the viewport and hides it off-screen', () => {
    const clamped = resolvePopoverRect(new DOMRect(1150, 100, 200, 24), viewport)
    expect(clamped.left).toBe(1200 - 8 - 200)
    expect(resolvePopoverRect(new DOMRect(0, -40, 120, 24), viewport).visible).toBe(
      false,
    )
  })

  it('honours align when the panel is narrower than the trigger', () => {
    const anchor = new DOMRect(100, 100, 200, 24)
    expect(resolvePopoverRect(anchor, viewport, { align: 'end' }).left).toBe(300 - 200)
    expect(resolvePopoverRect(anchor, viewport, { align: 'start' }).left).toBe(100)
  })
})

// jsdom tidak punya tata letak: beri pemicu ukuran dan viewport agar
// resolvePopoverRect menandainya terlihat.
function stubLayout(width = 1200, height = 800) {
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(width)
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(height)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(100, 100, 120, 24),
  )
}

function renderSelect(onValueChange = vi.fn(), value = '10') {
  return render(
    <div style={{ overflow: 'hidden', height: 24 }}>
      <Select value={value} onValueChange={onValueChange}>
        <SelectTrigger aria-label="Baris per halaman">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="10">10 / halaman</SelectItem>
          <SelectItem value="25">25 / halaman</SelectItem>
          <SelectItem value="50">50 / halaman</SelectItem>
        </SelectContent>
      </Select>
    </div>,
  )
}

const openMenu = () =>
  act(() => {
    fireEvent.click(screen.getByRole('combobox', { name: 'Baris per halaman' }))
  })

describe('Select', () => {
  it('shows the label of the selected item in the trigger', () => {
    stubLayout()
    renderSelect()
    expect(screen.getByRole('combobox').textContent).toContain('10 / halaman')
  })

  it('renders the listbox in a portal so overflow-hidden parents cannot clip it', () => {
    stubLayout()
    renderSelect()
    openMenu()

    const listbox = screen.getByRole('listbox')
    expect(listbox.parentElement).toBe(document.body)
    expect(listbox.className).toContain('fixed')
    expect(screen.getAllByRole('option')).toHaveLength(3)
    expect(
      screen.getByRole('option', { name: '10 / halaman' }).getAttribute(
        'aria-selected',
      ),
    ).toBe('true')
  })

  it('reads options produced by a mapped array expression', () => {
    // Regression: `<SelectContent>{items.map(...)}</SelectContent>` menyimpan
    // item di array bersarang. Dulu walker tidak menelusurinya sehingga label
    // trigger kosong padahal item terpilih ada.
    stubLayout()
    const providers = ['antigravity', 'codebuddy']
    render(
      <Select value="codebuddy" onValueChange={() => {}}>
        <SelectTrigger aria-label="Provider">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">Semua provider</SelectItem>
          {providers.map((p) => (
            <SelectItem key={p} value={p}>
              {p}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>,
    )

    expect(screen.getByRole('combobox').textContent).toContain('codebuddy')
    act(() => {
      fireEvent.click(screen.getByRole('combobox', { name: 'Provider' }))
    })
    expect(screen.getAllByRole('option')).toHaveLength(3)
  })

  it('reads options from sibling and nested mapped arrays', () => {
    // Regression yang lebih dalam: walker lama hanya menelusuri satu level
    // array. Dua `{a.map(...)}` bersaudara, atau map di dalam <SelectGroup>,
    // membuat item setelah array pertama tidak terbaca — label trigger kosong.
    stubLayout()
    const first = ['aa', 'ab']
    const second = ['ba', 'bb']
    render(
      <Select value="bb" onValueChange={() => {}}>
        <SelectTrigger aria-label="Provider">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectLabel>Grup</SelectLabel>
            {first.map((v) => (
              <SelectItem key={v} value={v}>
                {v}
              </SelectItem>
            ))}
          </SelectGroup>
          {second.map((v) => (
            <SelectItem key={v} value={v}>
              {v}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>,
    )

    expect(screen.getByRole('combobox').textContent).toContain('bb')
    act(() => {
      fireEvent.click(screen.getByRole('combobox', { name: 'Provider' }))
    })
    expect(screen.getAllByRole('option')).toHaveLength(4)
  })

  it('selects an option clicked inside the portal', () => {
    stubLayout()
    const onValueChange = vi.fn()
    renderSelect(onValueChange)
    openMenu()

    act(() => {
      fireEvent.mouseDown(screen.getByRole('option', { name: '25 / halaman' }))
      fireEvent.click(screen.getByRole('option', { name: '25 / halaman' }))
    })

    expect(onValueChange).toHaveBeenCalledWith('25')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('supports keyboard navigation and Enter to pick', () => {
    stubLayout()
    const onValueChange = vi.fn()
    renderSelect(onValueChange)

    const trigger = screen.getByRole('combobox')
    act(() => {
      fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    })
    expect(screen.getByRole('listbox')).toBeTruthy()

    act(() => {
      fireEvent.keyDown(screen.getByRole('listbox'), { key: 'ArrowDown' })
      fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Enter' })
    })

    expect(onValueChange).toHaveBeenCalledWith('25')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('closes on Escape and on an outside click', () => {
    stubLayout()
    renderSelect()

    openMenu()
    act(() => {
      fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' })
    })
    expect(screen.queryByRole('listbox')).toBeNull()

    openMenu()
    act(() => {
      fireEvent.mouseDown(document.body)
    })
    expect(screen.queryByRole('listbox')).toBeNull()
  })
})
