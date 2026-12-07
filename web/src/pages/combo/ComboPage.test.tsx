import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from '@/contexts/ThemeProvider'
import { SonnerProvider } from '@/contexts/SonnerProvider'
import ComboPage from './ComboPage'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 300, status, text: async () => JSON.stringify(body) } as Response
}

describe('ComboPage feedback', () => {
  it('reports a saved member order with a success toast', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = []
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      const method = (init as RequestInit | undefined)?.method ?? 'GET'
      calls.push({ url, method, body: init?.body ? String(init.body) : undefined })
      if (url.startsWith('/v1/admin/combos')) {
        return method === 'GET'
          ? jsonResponse({ data: [{ name: 'coding', models: ['a/one', 'b/two'] }] })
          : jsonResponse({})
      }
      if (url.startsWith('/v1/models')) return jsonResponse({ data: [] })
      return jsonResponse({}, 404)
    })
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    try {
      render(
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <SonnerProvider>
              <ComboPage />
            </SonnerProvider>
          </ThemeProvider>
        </QueryClientProvider>,
      )

      fireEvent.click(await screen.findByLabelText('Buka combo coding'))
      fireEvent.click(screen.getByLabelText('Turunkan prioritas a/one'))
      fireEvent.click(screen.getByText('Simpan urutan'))

      await vi.waitFor(() => {
        expect(
          document.querySelector('[data-sonner-toast]')?.textContent,
        ).toContain('Urutan prioritas coding disimpan.')
      })
      expect(
        calls.some(
          (c) =>
            c.url === '/v1/admin/combos/coding' &&
            c.method === 'PATCH' &&
            c.body?.includes('b/two'),
        ),
      ).toBe(true)
    } finally {
      queryClient.clear()
      fetchSpy.mockRestore()
      vi.restoreAllMocks()
    }
  })
})
