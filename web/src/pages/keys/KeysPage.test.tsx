// Tenant keys live on their own page (/keys) since the Settings redesign.
// Regression coverage carried over from the old settings card: exactly one
// destructive action per active key (Revoke -> DELETE, never PATCH), and
// revoked keys expose no actions at all.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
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
      // Row actions are disabled too: a server that cannot manage keys must
      // not offer an Edit/Revoke that would only fail on submit.
      for (const action of screen.queryAllByRole('button', { name: /^(Edit|Revoke)$/ })) {
        expect((action as HTMLButtonElement).disabled).toBe(true)
      }
    } finally {
      queryClient.clear()
      fetchSpy.mockRestore()
      vi.restoreAllMocks()
    }
  })

  it('resets to page 1 when the search narrows the list', async () => {
    const keys = Array.from({ length: 12 }, (_, i) => ({
      ...activeRow,
      id: i + 1,
      name: `tim-${String(i + 1).padStart(2, '0')}`,
    }))
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.startsWith('/v1/keys')) return jsonResponse({ keys })
      return jsonResponse({}, 404)
    })
    const queryClient = renderPage()
    try {
      await screen.findByText('tim-01')
      fireEvent.click(screen.getByRole('button', { name: 'Halaman berikutnya' }))
      fireEvent.change(screen.getByLabelText('Cari nama atau prefix key'), {
        target: { value: 'tim-12' },
      })
      expect(await screen.findByText('tim-12')).toBeTruthy()
      expect(screen.getByText('1–1 dari 1 key')).toBeTruthy()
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
        return jsonResponse({ ...activeRow, id: 3, name: 'baru', key: '«redacted:sk-…»' }, 201)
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
      expect(await screen.findByText('«redacted:sk-…»')).toBeTruthy()
    } finally {
      queryClient.clear()
      fetchSpy.mockRestore()
      vi.restoreAllMocks()
    }
  })
})

// jsdom reports a zero-size rect for every element, which the popover reads as
// "anchor off screen". Give anchors a real box so the panel renders.
function stubAnchorRect() {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    top: 120,
    bottom: 148,
    left: 320,
    right: 420,
    width: 100,
    height: 28,
    x: 320,
    y: 120,
    toJSON: () => ({}),
  } as DOMRect)
}

const usageBody = {
  object: 'list',
  generated_at: '2026-12-11T00:00:00Z',
  totals: {},
  data: [
    { key: 'key:tim-backend', cost_usd: 8, total_tokens: 4000, requests: 12 },
    { key: 'key:tim-frontend', cost_usd: 9.5, total_tokens: 4500, requests: 9 },
    { key: 'key:tim-lama', cost_usd: 2, total_tokens: 1000, requests: 4 },
  ],
}

describe('KeysPage — usage, limits and stats', () => {
  it('tints 75–89% warning and ≥90% danger, and the popover shows usage', async () => {
    stubAnchorRect()
    const keys = [
      activeRow,
      { ...activeRow, id: 3, name: 'tim-frontend' },
      revokedRow,
    ]
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.startsWith('/v1/usage')) return jsonResponse(usageBody)
      if (url.startsWith('/v1/keys')) return jsonResponse({ keys })
      return jsonResponse({}, 404)
    })
    const queryClient = renderPage()
    try {
      await screen.findByText('tim-backend')
      await screen.findByText('tim-frontend')
      // Row tint: 8/10 → 80% warning, 9.5/10 → 95% danger, revoked neutral.
      const rowOf = (name: string) =>
        screen.getByRole('button', { name: `Lihat pemakaian ${name}` }).closest('tr') as HTMLElement
      expect(rowOf('tim-backend').className).toContain('bg-warning-soft')
      expect(rowOf('tim-frontend').className).toContain('bg-danger-soft')
      expect(rowOf('tim-lama').className).not.toContain('-soft')
      // Spend includes revoked keys: 8 + 9.5 + 2
      expect(screen.getByText('$19.50')).toBeTruthy()

      fireEvent.click(screen.getByRole('button', { name: 'Lihat pemakaian tim-backend' }))
      const dialog = await screen.findByRole('dialog', { name: 'Pemakaian tim-backend' })
      expect(dialog.textContent).toContain('$8.00')
      expect(dialog.textContent).toContain('80%')
      expect(dialog.textContent).toContain('$2.00')
    } finally {
      queryClient.clear()
      fetchSpy.mockRestore()
      vi.restoreAllMocks()
    }
  })

  it('shows no percent or progress for a key without limits', async () => {
    stubAnchorRect()
    const keys = [{ ...activeRow, id: 7, name: 'tanpa-limit', budget_usd: 0, limit_token: 0 }]
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.startsWith('/v1/usage')) {
        return jsonResponse({
          ...usageBody,
          data: [{ key: 'key:tanpa-limit', cost_usd: 5, total_tokens: 900, requests: 3 }],
        })
      }
      if (url.startsWith('/v1/keys')) return jsonResponse({ keys })
      return jsonResponse({}, 404)
    })
    const queryClient = renderPage()
    try {
      await screen.findByText('tanpa-limit')
      const row = screen.getByText('tanpa-limit').closest('tr') as HTMLElement
      expect(row.querySelector('[role="progressbar"]')).toBeNull()
      expect(screen.queryByText('0%')).toBeNull()

      fireEvent.click(screen.getByRole('button', { name: 'Lihat pemakaian tanpa-limit' }))
      const dialog = await screen.findByRole('dialog', { name: 'Pemakaian tanpa-limit' })
      // % budget, % limit token and remaining budget all read "tanpa batas".
      expect(within(dialog).getAllByText('tanpa batas')).toHaveLength(3)
    } finally {
      queryClient.clear()
      fetchSpy.mockRestore()
      vi.restoreAllMocks()
    }
  })

  it('hides the stats strip when key management is disabled', async () => {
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
      expect(screen.queryByText('Total key')).toBeNull()
    } finally {
      queryClient.clear()
      fetchSpy.mockRestore()
      vi.restoreAllMocks()
    }
  })

  it('warns that management is open without a master key when require_keys is off', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.startsWith('/v1/keys')) return jsonResponse({ keys: [activeRow] })
      if (url.startsWith('/v1/admin/status')) {
        return jsonResponse({
          object: 'admin_status',
          auth_enabled: false,
          require_keys: false,
          key_management_open: true,
        })
      }
      return jsonResponse({}, 404)
    })
    const queryClient = renderPage()
    try {
      await screen.findByText('tim-backend')
      expect(screen.getByText(/Key management terbuka tanpa master key/)).toBeTruthy()
      // The keys still work: the table row is there and Create is enabled.
      expect((screen.getByRole('button', { name: 'Buat key' }) as HTMLButtonElement).disabled).toBe(false)
    } finally {
      queryClient.clear()
      fetchSpy.mockRestore()
      vi.restoreAllMocks()
    }
  })

  it('explains the loopback guard when require_keys is off on a public listener', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.startsWith('/v1/keys')) {
        return jsonResponse(
          { error: { message: 'API key management requires -api-key', code: 'key_management_disabled' } },
          403,
        )
      }
      if (url.startsWith('/v1/admin/status')) {
        return jsonResponse({
          object: 'admin_status',
          auth_enabled: false,
          require_keys: false,
          key_management_open: false,
        })
      }
      return jsonResponse({}, 404)
    })
    const queryClient = renderPage()
    try {
      expect(await screen.findByText(/hanya berlaku bila server listen di alamat loopback/)).toBeTruthy()
      expect(screen.queryByText(/membutuhkan master key di server/)).toBeNull()
    } finally {
      queryClient.clear()
      fetchSpy.mockRestore()
      vi.restoreAllMocks()
    }
  })

  it('shows an em dash when the usage query is unavailable', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.startsWith('/v1/keys')) return jsonResponse({ keys: [activeRow] })
      return jsonResponse({}, 404)
    })
    const queryClient = renderPage()
    try {
      await screen.findByText('tim-backend')
      // Both usage-dependent cards state the query is off.
      expect(screen.getAllByText('Usage tidak tersedia')).toHaveLength(2)
      expect(screen.getByText('Total key')).toBeTruthy()
      expect(screen.getAllByText('—').length).toBeGreaterThan(0)
    } finally {
      queryClient.clear()
      fetchSpy.mockRestore()
      vi.restoreAllMocks()
    }
  })
})
