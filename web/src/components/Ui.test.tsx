import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { ApiError } from '@/lib/apiClient'
import { AnimatedNumber, Badge, EmptyState, ErrorBox, Progress, SearchInput, Spinner, StatusPill, fmtBytes, fmtCostLocal, fmtDuration, fmtNum, fmtUsd, statusTone } from './ui'

describe('format helpers', () => {
  it('fmtNum memakai pemisah ribuan id-ID dan — untuk kosong', () => {
    expect(fmtNum(1234567)).toBe('1.234.567')
    expect(fmtNum(undefined)).toBe('—')
    expect(fmtNum(null)).toBe('—')
  })

  it('fmtCostLocal memakai rupiah untuk locale id dan dolar untuk lainnya', () => {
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

  it('fmtUsd selalu dua desimal dan fmtBytes menangani kosong', () => {
    expect(fmtUsd(1.5)).toBe('$1.50')
    expect(fmtUsd(83.999)).toBe('$84.00')
    expect(fmtUsd(1234.5)).toBe('$1,234.50')
    expect(fmtUsd(undefined)).toBe('—')
    expect(fmtBytes(2048)).toBe('2.0 KB')
    expect(fmtBytes(undefined)).toBe('—')
  })

  it('fmtDuration memakai detik mulai 1 detik dan koma id-ID', () => {
    expect(fmtDuration(4341)).toBe('4,3 s')
    expect(fmtDuration(1000)).toBe('1,0 s')
    expect(fmtDuration(774)).toBe('774 ms')
    expect(fmtDuration(undefined)).toBe('—')
  })
})

describe('komponen ui (smoke)', () => {
  it('Badge menampilkan children', () => {
    render(<Badge tone="success">ready</Badge>)
    expect(screen.getByText('ready').textContent).toBe('ready')
  })

  it('EmptyState menyebut judul dan langkah selanjutnya', () => {
    render(
      <EmptyState
        title="Belum ada model"
        hint="Periksa konfigurasi provider di server."
      />,
    )
    expect(screen.getByText('Belum ada model').textContent).toBe('Belum ada model')
    expect(
      screen.getByText('Periksa konfigurasi provider di server.').textContent,
    ).toBe('Periksa konfigurasi provider di server.')
  })

  it('ErrorBox menyebut penyebab saat server tidak terjangkau', () => {
    render(<ErrorBox error={new ApiError(0, 'Tidak dapat terhubung ke server')} />)
    // Judul dan pesan memakai kalimat yang sama — keduanya harus tampil.
    expect(screen.getAllByText('Tidak dapat terhubung ke server')).toHaveLength(2)
  })

  it('AnimatedNumber menampilkan nilai awal tanpa animasi dari nol', () => {
    render(<AnimatedNumber value={1234} />)
    expect(screen.getByText('1.234')).toBeTruthy()
  })

  it('Spinner memberi tahu apa yang dimuat', () => {
    render(<Spinner label="Memuat model…" />)
    expect(screen.getByRole('status').textContent).toContain('Memuat model…')
  })

  it('Progress clamps value into a 0-100 progressbar', () => {
    const { rerender } = render(<Progress value={120} aria-label="Kuota" />)
    expect(screen.getByRole('progressbar', { name: 'Kuota' }).getAttribute('aria-valuenow')).toBe('100')
    rerender(<Progress value={-5} aria-label="Kuota" />)
    expect(screen.getByRole('progressbar', { name: 'Kuota' }).getAttribute('aria-valuenow')).toBe('0')
    rerender(<Progress aria-label="Kuota" />)
    expect(screen.getByRole('progressbar', { name: 'Kuota' }).getAttribute('aria-valuenow')).toBeNull()
  })

  it('statusTone memetakan kelas kode HTTP', () => {
    expect(statusTone(200)).toBe('success')
    expect(statusTone(302)).toBe('neutral')
    expect(statusTone(429)).toBe('warning')
    expect(statusTone(503)).toBe('danger')
  })

  it('StatusPill menampilkan kode status dan — untuk nilai kosong', () => {
    const { rerender } = render(<StatusPill status={503} />)
    expect(screen.getByText('503').textContent).toBe('503')
    rerender(<StatusPill status={0} />)
    expect(screen.getByText('—').textContent).toBe('—')
  })

  it('SearchInput meneruskan ketikan sebagai string', () => {
    let typed = ''
    render(
      <SearchInput
        value=""
        onChange={(v) => {
          typed = v
        }}
        ariaLabel="Cari combo"
        placeholder="Cari combo…"
      />,
    )
    const input = screen.getByLabelText('Cari combo')
    fireEvent.change(input, { target: { value: 'gpt' } })
    expect(typed).toBe('gpt')
  })
})
