import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from '@/contexts/ThemeProvider'
import { SonnerProvider } from '@/contexts/SonnerProvider'
import TenantKeyDialog from './TenantKeyDialog'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 300, status, text: async () => JSON.stringify(body) } as Response
}

describe('TenantKeyDialog copy button', () => {
  it('copies the created key to the clipboard', async () => {
    const created = {
      id: 1,
      name: 'test-key',
      prefix: 'sk-test',
      created_at: '2026-12-08T00:00:00Z',
      budget_usd: 0,
      limit_token: 0,
      key: 'sk-test-abc123',
    }
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => jsonResponse(created),
    )
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    try {
      render(
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <SonnerProvider>
              <TenantKeyDialog initial={null} onClose={vi.fn()} />
            </SonnerProvider>
          </ThemeProvider>
        </QueryClientProvider>,
      )

      fireEvent.change(screen.getByPlaceholderText('mis. tim-backend'), {
        target: { value: 'test-key' },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Buat key' }))

      await waitFor(() => {
        expect(screen.getByText('Key Baru Dibuat')).toBeTruthy()
      })
      expect(screen.getByText('sk-test-abc123')).toBeTruthy()
      expect(fetchSpy).toHaveBeenCalledWith(
        '/v1/keys',
        expect.objectContaining({ method: 'POST' }),
      )

      // The created view must offer a working copy action, not just the
      // "copy now" instruction.
      const copyButton = screen.getByRole('button', { name: 'Salin' })
      fireEvent.click(copyButton)
      await waitFor(() => {
        expect(writeText).toHaveBeenCalledWith('sk-test-abc123')
      })
      expect(screen.getByRole('button', { name: 'Tersalin' })).toBeTruthy()
    } finally {
      queryClient.clear()
      fetchSpy.mockRestore()
      vi.restoreAllMocks()
    }
  })
})
