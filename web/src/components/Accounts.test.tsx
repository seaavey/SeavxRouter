import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { AccountQuota } from '@/lib/apiTypes'
import AccountTable from './AccountTable'

// Config vitest repo ini tanpa globals/auto-cleanup, jadi bersihkan manual.
afterEach(cleanup)

const acc = (over: Partial<AccountQuota>): AccountQuota => ({
  provider: 'qoder',
  status: 'ready',
  ...over,
})

describe('AccountTable', () => {
  it('mengurutkan terpakai terendah dulu, bukan urutan server', () => {
    render(
      <AccountTable
        accounts={[
          acc({
            email: 'habis@x.y',
            status: 'limited',
            windows: [{ group: 'Credits', used_percent: 100 }],
          }),
          acc({
            email: 'segar@x.y',
            windows: [{ group: 'Credits', used_percent: 0 }],
          }),
          acc({
            email: 'kena-ban@x.y',
            status: 'banned',
            windows: [{ group: 'Credits', used_percent: 0 }],
          }),
        ]}
      />,
    )
    const cells = screen.getAllByText(/@x\.y/).map((el) => el.textContent)
    // Akun ban barnya 0% tetapi tetap paling bawah: kelompok status
    // didahulukan daripada persen terpakai.
    expect(cells).toEqual(['segar@x.y', 'habis@x.y', 'kena-ban@x.y'])
    expect(screen.getByText('banned')).toBeTruthy()
  })

  it('kolom Terpakai menampilkan window terpanas akun', () => {
    render(
      <AccountTable
        accounts={[
          acc({
            email: 'multi@x.y',
            windows: [
              { name: '5h', used_percent: 10, resets_at: '2026-12-07T12:00:00Z' },
              { name: 'weekly', used_percent: 90, resets_at: '2026-12-13T12:00:00Z' },
            ],
          }),
        ]}
      />,
    )
    expect(screen.getByText('90%')).toBeTruthy()
    expect(screen.getByText('+1')).toBeTruthy()
    expect(screen.getByRole('progressbar', { name: 'weekly terpakai' })).toBeTruthy()
  })

  it('expand membuka detail lengkap: tier, ID, dan semua window', () => {
    render(
      <AccountTable
        accounts={[
          acc({
            email: 'multi@x.y',
            account_id: 'acc-123',
            tier: 'personal_professional_trial',
            windows: [
              { name: '5h', used_percent: 10 },
              { name: 'weekly', used_percent: 90 },
            ],
          }),
        ]}
      />,
    )
    // Detail belum terbuka: tier dan window kedua belum tampil.
    expect(screen.queryByText('personal_professional_trial')).toBeNull()
    expect(screen.queryByText('5h terpakai')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /detail multi@x\.y/ }))

    expect(screen.getByText('personal_professional_trial')).toBeTruthy()
    expect(screen.getByText('acc-123')).toBeTruthy()
    expect(screen.getByText('5h')).toBeTruthy()
    expect(screen.getByText('weekly')).toBeTruthy()
  })

  it('animasi tutup: detail tetap ter-mount sesaat lalu hilang dari DOM', async () => {
    render(
      <AccountTable
        accounts={[
          acc({
            email: 'multi@x.y',
            tier: 'personal_professional_trial',
            windows: [{ name: '5h', used_percent: 10 }],
          }),
        ]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /detail multi@x\.y/ }))
    expect(screen.getByText('personal_professional_trial')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Tutup detail multi@x\.y/ }))
    // Masih tampil selama animasi tutup berjalan.
    expect(screen.getByText('personal_professional_trial')).toBeTruthy()
    await waitFor(() => {
      expect(screen.queryByText('personal_professional_trial')).toBeNull()
    })
  })

  it('hanya 10 baris pertama tampil sampai "Tampilkan semua" ditekan', () => {
    const accounts = Array.from({ length: 11 }, (_, i) =>
      acc({
        email: `akun${String(i).padStart(2, '0')}@x.y`,
        windows: [{ group: 'Credits', used_percent: i }],
      }),
    )
    render(<AccountTable accounts={accounts} />)

    expect(screen.queryByText('akun10@x.y')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Tampilkan semua 11 akun/ }))
    expect(screen.getByText('akun10@x.y')).toBeTruthy()
  })

  it('menampilkan kerangka saat pending, bukan empty state', () => {
    render(<AccountTable accounts={[]} pending />)
    expect(screen.getByRole('status').textContent).toContain('Memuat akun…')
    expect(screen.queryByText('Tidak ada akun terdeteksi')).toBeNull()
  })
})
