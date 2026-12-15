import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { ApiError } from '@/lib/apiClient'
import { AnimatedNumber, Badge, EmptyState, ErrorBox, Progress, SearchInput, Spinner, StatusPill, fmtBytes, fmtCostLocal, fmtDuration, fmtNum, fmtUsd, statusTone } from './ui'

describe('format helpers', () => {
  it('fmtNum uses en-US thousands separators and — for empty', () => {
    expect(fmtNum(1234567)).toBe('1,234,567')
    expect(fmtNum(undefined)).toBe('—')
    expect(fmtNum(null)).toBe('—')
  })

  it('fmtCostLocal uses rupiah for id locales and dollars otherwise', () => {
    const original = Object.getOwnPropertyDescriptor(window.navigator, 'language')
    try {
      Object.defineProperty(window.navigator, 'language', { value: 'id-ID', configurable: true })
      Object.defineProperty(window.navigator, 'languages', { value: ['id-ID'], configurable: true })
      expect(fmtCostLocal(0.0004)).toBe('Rp 7')
      Object.defineProperty(window.navigator, 'language', { value: 'en-US', configurable: true })
      Object.defineProperty(window.navigator, 'languages', { value: ['en-US'], configurable: true })
      expect(fmtCostLocal(0.0004)).toBe('$0.0004')
    } finally {
      if (original) Object.defineProperty(window.navigator, 'language', original)
    }
    expect(fmtCostLocal(undefined)).toBe('—')
  })

  it('fmtUsd always shows two decimals and fmtBytes handles empty', () => {
    expect(fmtUsd(1.5)).toBe('$1.50')
    expect(fmtUsd(83.999)).toBe('$84.00')
    expect(fmtUsd(1234.5)).toBe('$1,234.50')
    expect(fmtUsd(undefined)).toBe('—')
    expect(fmtBytes(2048)).toBe('2.0 KB')
    expect(fmtBytes(undefined)).toBe('—')
  })

  it('fmtDuration uses seconds from 1s up, with an en-US decimal point', () => {
    expect(fmtDuration(4341)).toBe('4.3 s')
    expect(fmtDuration(1000)).toBe('1.0 s')
    expect(fmtDuration(774)).toBe('774 ms')
    expect(fmtDuration(undefined)).toBe('—')
  })
})

describe('ui components (smoke)', () => {
  it('Badge renders its children', () => {
    render(<Badge tone="success">ready</Badge>)
    expect(screen.getByText('ready').textContent).toBe('ready')
  })

  it('EmptyState states the title and the next step', () => {
    render(
      <EmptyState
        title="No models yet"
        hint="Check the provider configuration on the server."
      />,
    )
    expect(screen.getByText('No models yet').textContent).toBe('No models yet')
    expect(
      screen.getByText('Check the provider configuration on the server.').textContent,
    ).toBe('Check the provider configuration on the server.')
  })

  it('ErrorBox states the cause when the server is unreachable', () => {
    render(<ErrorBox error={new ApiError(0, "Couldn't connect to the server")} />)
    // Judul dan pesan memakai kalimat yang sama — keduanya harus tampil.
    expect(screen.getAllByText("Couldn't connect to the server")).toHaveLength(2)
  })

  it('AnimatedNumber shows the initial value without animating from zero', () => {
    render(<AnimatedNumber value={1234} />)
    expect(screen.getByText('1,234')).toBeTruthy()
  })

  it('Spinner says what is loading', () => {
    render(<Spinner label="Loading models…" />)
    expect(screen.getByRole('status').textContent).toContain('Loading models…')
  })

  it('Progress clamps value into a 0-100 progressbar', () => {
    const { rerender } = render(<Progress value={120} aria-label="Quota" />)
    expect(screen.getByRole('progressbar', { name: 'Quota' }).getAttribute('aria-valuenow')).toBe('100')
    rerender(<Progress value={-5} aria-label="Quota" />)
    expect(screen.getByRole('progressbar', { name: 'Quota' }).getAttribute('aria-valuenow')).toBe('0')
    rerender(<Progress aria-label="Quota" />)
    expect(screen.getByRole('progressbar', { name: 'Quota' }).getAttribute('aria-valuenow')).toBeNull()
  })

  it('statusTone maps HTTP status classes', () => {
    expect(statusTone(200)).toBe('success')
    expect(statusTone(302)).toBe('neutral')
    expect(statusTone(429)).toBe('warning')
    expect(statusTone(503)).toBe('danger')
  })

  it('StatusPill shows the status code and — for empty values', () => {
    const { rerender } = render(<StatusPill status={503} />)
    expect(screen.getByText('503').textContent).toBe('503')
    rerender(<StatusPill status={0} />)
    expect(screen.getByText('—').textContent).toBe('—')
  })

  it('SearchInput forwards typing as a string', () => {
    let typed = ''
    render(
      <SearchInput
        value=""
        onChange={(v) => {
          typed = v
        }}
        ariaLabel="Search combos"
        placeholder="Search combos…"
      />,
    )
    const input = screen.getByLabelText('Search combos')
    fireEvent.change(input, { target: { value: 'gpt' } })
    expect(typed).toBe('gpt')
  })
})
