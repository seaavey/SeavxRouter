import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { createAppRouter } from '@/Router'
import { AuthProvider } from '@/contexts/AuthProvider'
import { ThemeProvider } from '@/contexts/ThemeProvider'
import { SonnerProvider } from '@/contexts/SonnerProvider'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const status = {
  object: 'admin_status',
  version: 'v1.2.3',
  commit: 'a1b2c3d4e5',
  uptime_seconds: 3600,
  listen_addr: '127.0.0.1:20128',
  usage_db: true,
  keys_db: true,
  auth_enabled: true,
  providers: 2,
  accounts: 2,
  models: 3,
  combos: 0,
}

const adminModels = [
  { id: 'respan/aion-2.0', owned_by: 'respan', hidden: false },
  { id: 'respan/other', owned_by: 'respan', hidden: false },
  { id: 'nvidia/x', owned_by: 'nvidia', hidden: false },
]

function jsonResponse(body: unknown, statusCode = 200) {
  return {
    ok: statusCode < 300,
    status: statusCode,
    text: async () => JSON.stringify(body),
  } as Response
}

describe('ModelsPage hide_except', () => {
  it('hides everything except the checked keepers after confirmation', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = []
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      const method = (init as RequestInit | undefined)?.method ?? 'GET'
      calls.push({ url, method, body: init?.body ? String(init.body) : undefined })
      if (url.startsWith('/v1/admin/models')) {
        return method === 'POST'
          ? jsonResponse({
              object: 'admin_model',
              action: 'hide_except',
              hidden_count: 2,
              kept: ['respan/aion-2.0'],
            })
          : jsonResponse({ object: 'admin_models', data: adminModels, hidden: [] })
      }
      if (url.startsWith('/v1/admin/pricing')) {
        return jsonResponse({ object: 'admin_pricing', source: '', pricing_file: '', data: [] })
      }
      if (url.startsWith('/v1/admin/status')) return jsonResponse(status)
      if (url.startsWith('/v1/quota')) return jsonResponse({ data: [] })
      return jsonResponse({}, 404)
    })
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    try {
      window.history.pushState({}, '', '/admin/models')
      const router = createAppRouter()
      await router.load()
      render(
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <AuthProvider>
              <SonnerProvider>
                <RouterProvider router={router} />
              </SonnerProvider>
            </AuthProvider>
          </ThemeProvider>
        </QueryClientProvider>,
      )

      expect(await screen.findByText('respan/aion-2.0')).toBeTruthy()

      // Check one keeper, then open the confirm dialog: it names what
      // stays visible and how many models will be hidden.
      fireEvent.click(screen.getByLabelText('Tetap tampilkan respan/aion-2.0'))
      fireEvent.click(screen.getByRole('button', { name: 'Sembunyikan sisanya' }))
      const dialog = await screen.findByRole('dialog')
      expect(within(dialog).getByText('respan/aion-2.0')).toBeTruthy()
      expect(dialog.textContent).toContain('2 model lainnya')
      expect(dialog.textContent).toContain('akan disembunyikan dari katalog publik')

      // Cancelling must not send the hide_except request.
      fireEvent.click(within(dialog).getByRole('button', { name: 'Batal' }))
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull()
      })
      expect(calls.some((c) => c.method === 'POST')).toBe(false)

      // Reopen and confirm: exactly the checked model goes out as ids.
      fireEvent.click(screen.getByRole('button', { name: 'Sembunyikan sisanya' }))
      const reopened = await screen.findByRole('dialog')
      fireEvent.click(within(reopened).getByRole('button', { name: 'Sembunyikan sisanya' }))

      await waitFor(() => {
        expect(calls.some((c) => c.method === 'POST')).toBe(true)
      })
      const post = calls.find((c) => c.method === 'POST')
      expect(post?.url).toBe('/v1/admin/models')
      expect(post?.body).toBe(
        JSON.stringify({ action: 'hide_except', ids: ['respan/aion-2.0'] }),
      )
      await vi.waitFor(() => {
        expect(document.querySelector('[data-sonner-toast]')?.textContent).toContain(
          '2 model disembunyikan; 1 model tetap tampil.',
        )
      })
    } finally {
      queryClient.clear()
      fetchSpy.mockRestore()
      vi.restoreAllMocks()
    }
  }, 30_000)
})
