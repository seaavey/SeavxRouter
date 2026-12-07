// Tenant keys live on their own page (/keys) since the Settings redesign.
// Regression coverage carried over from the old settings card: exactly one
// destructive action per active key (Revoke -> DELETE, never PATCH), and
// revoked keys expose no actions at all.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from '@/contexts/ThemeProvider'
import { SonnerProvider } from '@/contexts/SonnerProvider'
import KeysPage from './KeysPage'

const activeRow = {
  id: 1,
  name: 'tim-backend',
  prefix: 'sk-svr-abc',
  created_at: '2026-12-06T00:00:00Z',
  revoked_at: null,
  budget_usd: 10,
  limit_token: 5000,
}
const revokedRow = {
  ...activeRow,
  id: 2,
  name: 'tim-lama',
  revoked_at: '2026-12-07T00:00:00Z',
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 300, status, text: async () => JSON.stringify(body) } as Response
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <SonnerProvider>
          <KeysPage />
        </SonnerProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  )
  return queryClient
}

describe('KeysPage — revoke and edit', () => {
  it('one Revoke per active key (DELETE, not PATCH), no actions on revoked keys, edit patches limits', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = []
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      const method = (init as RequestInit | undefined)?.method ?? 'GET'
      calls.push({ url, method, body: init?.body ? String(init.body) : undefined })
      // Real backend shape for GET /v1/keys is { keys: [...] }.
      if (url.startsWith('/v1/keys')) return jsonResponse({ keys: [activeRow, revokedRow] })
      return jsonResponse({}, 404)
    })
    const queryClient = renderPage()
    try {
      await screen.findByText('tim-backend')
      await screen.findByText('tim-lama')

      // Exactly one destructive action overall: Revoke on the active key.
      expect(screen.getAllByRole('button', { name: 'Revoke' })).toHaveLength(1)
      expect(screen.queryAllByRole('button', { name: 'Hapus' })).toHaveLength(0)
      // Edit only on the active key; the revoked row has no actions.
      expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(1)

      // Edit dialog patches budget/limit.
      fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
      await screen.findByText('Edit key "tim-backend"')
      fireEvent.change(screen.getByLabelText('Budget (USD/bulan)'), {
        target: { value: '25.5' },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Simpan perubahan' }))
      await vi.waitFor(() => {
        expect(calls.some((c) => c.url === '/v1/keys/1' && c.method === 'PATCH')).toBe(true)
      })
      const patch = calls.find((c) => c.method === 'PATCH')
      expect(JSON.parse(patch?.body ?? '{}')).toEqual({ budget_usd: 25.5, limit_token: 5000 })

      // Revoke opens the confirmation dialog and issues DELETE.
      fireEvent.click(screen.getByRole('button', { name: 'Revoke' }))
      await screen.findByText('Revoke key "tim-backend"?')
      const revokeButtons = screen.getAllByRole('button', { name: 'Revoke' })
      fireEvent.click(revokeButtons[revokeButtons.length - 1])
      await vi.waitFor(() => {
        expect(calls.some((c) => c.url === '/v1/keys/1' && c.method === 'DELETE')).toBe(true)
      })
    } finally {
      queryClient.clear()
      fetchSpy.mockRestore()
      vi.restoreAllMocks()
    }
  })

  it('403 without a master key explains the -api-key requirement instead of a generic load error', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.startsWith('/v1/keys')) {
        return jsonResponse(
          { error: { message: 'API key management requires -api-key', code: 'key_management_disabled' } },
          403,
        )
      }
      return jsonResponse({}, 404)
    })
    const queryClient = renderPage()
    try {
      expect(await screen.findByText(/Manajemen API key tenant membutuhkan master key/)).toBeTruthy()
      expect(screen.queryByText(/Gagal memuat data/)).toBeNull()
      expect(screen.queryByText('0 key terdaftar')).toBeNull()
      expect(screen.getByText('Manajemen key tidak tersedia di server ini')).toBeTruthy()
      expect((screen.getByRole('button', { name: 'Buat key' }) as HTMLButtonElement).disabled).toBe(true)
    } finally {
      queryClient.clear()
      fetchSpy.mockRestore()
      vi.restoreAllMocks()
    }
  })

  it('creating a key shows the plaintext once in the dialog result view', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      const method = (init as RequestInit | undefined)?.method ?? 'GET'
      if (url.startsWith('/v1/keys') && method === 'POST') {
        return jsonResponse({ ...activeRow, id: 3, name: 'baru', key: 'sk-svr-secret' }, 201)
      }
      if (url.startsWith('/v1/keys')) return jsonResponse({ keys: [] })
      return jsonResponse({}, 404)
    })
    const queryClient = renderPage()
    try {
      await screen.findByText('Belum ada API key tenant')
      // Header action and empty-state action share the label; either opens the dialog.
      fireEvent.click(screen.getAllByRole('button', { name: 'Buat key' })[0])
      await screen.findByText('Buat API key tenant')
      fireEvent.change(screen.getByLabelText('Nama key'), { target: { value: 'baru' } })
      const createButtons = screen.getAllByRole('button', { name: 'Buat key' })
      fireEvent.click(createButtons[createButtons.length - 1])
      expect(await screen.findByText('sk-svr-secret')).toBeTruthy()
    } finally {
      queryClient.clear()
      fetchSpy.mockRestore()
      vi.restoreAllMocks()
    }
  })
})
