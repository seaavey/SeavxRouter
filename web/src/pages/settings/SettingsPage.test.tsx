// Settings: kunci tenant hanya punya SATU aksi penghapusan, yaitu Revoke
// (DELETE /v1/keys/{id}). Sebelum perbaikan ada dua tombol — "Revoke" yang
// memanggil PATCH {"revoked": true} (selalu 400, karena handler PATCH hanya
// menerima budget_usd/limit_token) dan "Hapus" yang sebenarnya me-revoke.
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from '@/contexts/ThemeProvider'
import { SonnerProvider } from '@/contexts/SonnerProvider'
import SettingsPage from './SettingsPage'

const keyRow = {
  id: 1,
  name: 'tim-backend',
  prefix: 'sk-svr-abc',
  created_at: '2026-12-06T00:00:00Z',
  revoked_at: null,
  budget_usd: 0,
  limit_token: 0,
}

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 300, status, text: async () => JSON.stringify(body) } as Response
}

describe('Settings — aksi revoke key', () => {
  it('satu tombol Revoke per key aktif, tanpa tombol Hapus, dan klik memanggil DELETE (bukan PATCH)', async () => {
    const calls: Array<{ url: string; method: string }> = []
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      const method = (init as RequestInit | undefined)?.method ?? 'GET'
      calls.push({ url, method })
      if (url.startsWith('/v1/keys')) return jsonResponse({ data: [keyRow] })
      if (url.startsWith('/v1/admin/status')) return jsonResponse({ object: 'admin_status', version: 'dev' })
      if (url.startsWith('/v1/admin/combos')) return jsonResponse({ data: [] })
      if (url.startsWith('/v1/admin/models')) return jsonResponse({ data: [] })
      return jsonResponse({}, 404)
    })
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    try {
      render(
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <SonnerProvider>
              <SettingsPage />
            </SonnerProvider>
          </ThemeProvider>
        </QueryClientProvider>,
      )
      await screen.findByText('tim-backend')

      // Tepat satu aksi penghapusan per key aktif, berlabel Revoke.
      expect(screen.getAllByRole('button', { name: 'Revoke' })).toHaveLength(1)
      expect(screen.queryAllByRole('button', { name: 'Hapus' })).toHaveLength(0)

      // Klik Revoke membuka dialog konfirmasi (bukan window.confirm);
      // tombol konfirmasi di dialog juga berlabel Revoke.
      fireEvent.click(screen.getByRole('button', { name: 'Revoke' }))
      await screen.findByText('Revoke key "tim-backend"?')
      const revokeButtons = screen.getAllByRole('button', { name: 'Revoke' })
      fireEvent.click(revokeButtons[revokeButtons.length - 1])
      await vi.waitFor(() => {
        expect(calls.some((c) => c.url === '/v1/keys/1' && c.method === 'DELETE')).toBe(true)
      })
      expect(calls.some((c) => c.method === 'PATCH')).toBe(false)
    } finally {
      queryClient.clear()
      fetchSpy.mockRestore()
      vi.restoreAllMocks()
    }
  })
})
