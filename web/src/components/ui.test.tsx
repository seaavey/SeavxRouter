import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ApiError } from '../lib/api'
import { Badge, EmptyState, ErrorBox, Spinner, fmtBytes, fmtNum, fmtUsd } from './ui'

describe('format helpers', () => {
  it('fmtNum memakai pemisah ribuan id-ID dan — untuk kosong', () => {
    expect(fmtNum(1234567)).toBe('1.234.567')
    expect(fmtNum(undefined)).toBe('—')
    expect(fmtNum(null)).toBe('—')
  })

  it('fmtUsd dan fmtBytes menangani kosong', () => {
    expect(fmtUsd(1.5)).toBe('$1.5000')
    expect(fmtUsd(undefined)).toBe('—')
    expect(fmtBytes(2048)).toBe('2.0 KB')
    expect(fmtBytes(undefined)).toBe('—')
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

  it('Spinner memberi tahu apa yang dimuat', () => {
    render(<Spinner label="Memuat model…" />)
    expect(screen.getByRole('status').textContent).toContain('Memuat model…')
  })
})
