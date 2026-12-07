// Settings is now a lean system page: grouped server info plus
// security/session. Model management and tenant keys must NOT come back
// here (they live on the provider detail page and /keys respectively).
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { createAppRouter } from '@/Router'
import { AuthProvider } from '@/contexts/AuthProvider'
import { ThemeProvider } from '@/contexts/ThemeProvider'
import { SonnerProvider } from '@/contexts/SonnerProvider'

const status = {
  object: 'admin_status',
  version: 'v1.2.3',
  commit: 'a1b2c3d4e5',
  // 3 days + 4 hours, must render humanized, not raw seconds.
  uptime_seconds: 3 * 86400 + 4 * 3600,
  listen_addr: '127.0.0.1:20128',
  usage_db: true,
  keys_db: true,
  auth_enabled: true,
  providers: 8,
  accounts: 12,
  models: 312,
  combos: 3,
}

function jsonResponse(body: unknown, statusCode = 200) {
  return {
    ok: statusCode < 300,
    status: statusCode,
    text: async () => JSON.stringify(body),
  } as Response
}

describe('Settings page', () => {
  it('shows grouped server info and session section, without model/key management', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.startsWith('/v1/admin/status')) return jsonResponse(status)
      if (url.startsWith('/v1/quota')) return jsonResponse({ data: [] })
      return jsonResponse({}, 404)
    })
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    try {
      window.history.pushState({}, '', '/admin/settings')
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

      expect(await screen.findByRole('heading', { name: 'Settings' })).toBeTruthy()

      // Server readout: capacity numbers and label/value rows, humanized.
      expect(await screen.findByText('3 hari 4 jam')).toBeTruthy()
      // Version also appears in the sidebar footer.
      expect(screen.getAllByText('v1.2.3').length).toBeGreaterThanOrEqual(1)
      expect(screen.getByText('127.0.0.1:20128')).toBeTruthy()
      // Some labels also exist in the sidebar nav (Providers, Combo).
      for (const label of ['Providers', 'Akun', 'Model tampil', 'Combo', 'Usage DB', 'Keys DB']) {
        expect(screen.getAllByText(label).length).toBeGreaterThanOrEqual(1)
      }

      // Security/session card explains the master-key requirement.
      expect(screen.getByText(/membawa master key yang valid/)).toBeTruthy()
      expect(screen.getByRole('link', { name: /Kelola API key/ }).getAttribute('href')).toBe(
        '/admin/keys',
      )

      // No model management list and no tenant-key management here anymore.
      expect(screen.queryByText('Manajemen model')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Buat key' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Sembunyikan' })).toBeNull()
    } finally {
      queryClient.clear()
      fetchSpy.mockRestore()
      vi.restoreAllMocks()
    }
  }, 30_000)
})
