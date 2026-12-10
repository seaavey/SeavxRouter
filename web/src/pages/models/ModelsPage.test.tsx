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
  { id: 'nvidia/hidden-one', owned_by: 'nvidia', hidden: true },
]

function jsonResponse(body: unknown, statusCode = 200) {
  return {
    ok: statusCode < 300,
    status: statusCode,
    text: async () => JSON.stringify(body),
  } as Response
}

describe('ModelsPage selection actions', () => {
  it('hides only the selected models after confirmation', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = []
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      const method = (init as RequestInit | undefined)?.method ?? 'GET'
      calls.push({ url, method, body: init?.body ? String(init.body) : undefined })
      if (url.startsWith('/v1/admin/models')) {
        return method === 'POST'
          ? jsonResponse({ object: 'admin_model', id: 'respan/aion-2.0', hidden: true })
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

      // Hidden models are filtered out by default (status = "Tampil").
      expect(screen.queryByText('nvidia/hidden-one')).toBeNull()

      // Select one model: the dock offers to hide exactly that one.
      fireEvent.click(screen.getByLabelText('Pilih respan/aion-2.0'))
      const dock = await screen.findByRole('status')
      expect(dock.textContent).toContain('1 dipilih')
      const hideButton = within(dock).getByRole('button', { name: 'Sembunyikan 1 model terpilih' })
      expect(
        (within(dock).getByRole('button', { name: 'Tampilkan 0 model terpilih' }) as HTMLButtonElement)
          .disabled,
      ).toBe(true)

      fireEvent.click(hideButton)
      const dialog = await screen.findByRole('dialog')
      expect(within(dialog).getByText('respan/aion-2.0')).toBeTruthy()
      expect(dialog.textContent).toContain('1 model')

      // Cancelling must not send any visibility request.
      fireEvent.click(within(dialog).getByRole('button', { name: 'Batal' }))
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull()
      })
      expect(calls.some((c) => c.method === 'POST')).toBe(false)

      // Confirm: exactly the selected model goes out as a hide action.
      fireEvent.click(
        within(await screen.findByRole('status')).getByRole('button', {
          name: 'Sembunyikan 1 model terpilih',
        }),
      )
      const reopened = await screen.findByRole('dialog')
      fireEvent.click(within(reopened).getByRole('button', { name: /Sembunyikan 1 model/ }))

      await waitFor(() => {
        expect(calls.some((c) => c.method === 'POST')).toBe(true)
      })
      const posts = calls.filter((c) => c.method === 'POST')
      expect(posts).toHaveLength(1)
      expect(posts[0].url).toBe('/v1/admin/models')
      expect(posts[0].body).toBe(
        JSON.stringify({ action: 'hide', id: 'respan/aion-2.0' }),
      )
      // Selection is cleared after the action, so the dock disappears.
      await waitFor(() => {
        expect(screen.queryByRole('status')).toBeNull()
      })

      // "Pilih semua" selects every row in the view and clears it again.
      const selectAll = screen.getByLabelText(
        'Pilih semua model yang tampil',
      ) as HTMLInputElement
      fireEvent.click(selectAll)
      await waitFor(() => {
        expect(
          (screen.getByLabelText('Pilih respan/aion-2.0') as HTMLInputElement)
            .checked,
        ).toBe(true)
      })
      expect(selectAll.checked).toBe(true)
      fireEvent.click(selectAll)
      await waitFor(() => {
        expect(
          (screen.getByLabelText('Pilih respan/aion-2.0') as HTMLInputElement)
            .checked,
        ).toBe(false)
      })
      expect(selectAll.checked).toBe(false)
    } finally {
      queryClient.clear()
      fetchSpy.mockRestore()
      vi.restoreAllMocks()
    }
  }, 30_000)
})
