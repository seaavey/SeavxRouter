import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from '@/contexts/ThemeProvider'
import { SonnerProvider } from '@/contexts/SonnerProvider'
import ModelsCard from './ModelsCard'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 300, status, text: async () => JSON.stringify(body) } as Response
}

describe('ModelsCard visibility toggle', () => {
  it('shows a skeleton status badge and a loading button while the toggle is in flight', async () => {
    const pending = { resolve: null as ((res: Response) => void) | null }
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          pending.resolve = resolve
        }),
    )
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    const ui = (hidden: boolean) => (
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <SonnerProvider>
            <ModelsCard
              providerName="caffeine"
              defaultModel={undefined}
              models={[
                {
                  id: 'caffeine/router',
                  owned_by: 'caffeine',
                  hidden,
                  custom: false,
                },
              ]}
              hiddenCount={hidden ? 1 : 0}
              loading={false}
              unavailable={false}
              loadError={null}
              adminError={false}
              onRetry={vi.fn()}
              onRetryAdmin={vi.fn()}
            />
          </SonnerProvider>
        </ThemeProvider>
      </QueryClientProvider>
    )

    try {
      const view = render(ui(false))

      const table = screen.getByRole('table')
      expect(within(table).getByText('Tampil')).toBeTruthy()
      fireEvent.click(screen.getByLabelText('Sembunyikan model caffeine/router'))

      // While the request is in flight the status badge is replaced by a
      // pulsing skeleton and the action button shows its loading state.
      await waitFor(() => {
        expect(within(table).queryByText('Tampil')).toBeNull()
      })
      expect(document.querySelector('.animate-pulse')).not.toBeNull()
      expect(screen.getByText('Memproses…')).toBeTruthy()

      pending.resolve?.(jsonResponse({}))

      await waitFor(() => {
        expect(document.querySelector('[data-sonner-toast]')?.textContent).toContain(
          'Model caffeine/router disembunyikan dari katalog publik.',
        )
      })

      // The mutation is done but the catalog data still has the old flag:
      // the skeleton must stay instead of flashing the old badge back.
      expect(document.querySelector('.animate-pulse')).not.toBeNull()
      expect(within(screen.getByRole('table')).queryByText('Tampil')).toBeNull()

      // Once the refetched catalog carries the new flag, the real badge
      // takes over and the skeleton goes away.
      view.rerender(ui(true))
      await waitFor(() => {
        expect(document.querySelector('.animate-pulse')).toBeNull()
      })
      expect(within(screen.getByRole('table')).getByText('Tersembunyi')).toBeTruthy()
    } finally {
      queryClient.clear()
      fetchSpy.mockRestore()
      vi.restoreAllMocks()
    }
  })

  it('lets a custom model be deleted after confirmation, and only then', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        jsonResponse({ object: 'admin_model', id: 'caffeine/custom-1', removed: true }),
    )
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    try {
      render(
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <SonnerProvider>
              <ModelsCard
                providerName="caffeine"
                defaultModel={undefined}
                models={[
                  {
                    id: 'caffeine/custom-1',
                    owned_by: 'caffeine',
                    hidden: false,
                    custom: true,
                  },
                ]}
                hiddenCount={0}
                loading={false}
                unavailable={false}
                loadError={null}
                adminError={false}
                onRetry={vi.fn()}
                onRetryAdmin={vi.fn()}
              />
            </SonnerProvider>
          </ThemeProvider>
        </QueryClientProvider>,
      )

      fireEvent.click(
        screen.getByLabelText('Hapus model custom caffeine/custom-1'),
      )
      await waitFor(() => {
        expect(
          screen.getByText('Hapus model custom "caffeine/custom-1"?'),
        ).toBeTruthy()
      })

      // Cancelling must not send any request.
      fireEvent.click(screen.getByRole('button', { name: 'Batal' }))
      expect(fetchSpy).not.toHaveBeenCalled()

      fireEvent.click(
        screen.getByLabelText('Hapus model custom caffeine/custom-1'),
      )
      await waitFor(() => {
        expect(
          screen.getByText('Hapus model custom "caffeine/custom-1"?'),
        ).toBeTruthy()
      })
      fireEvent.click(screen.getByRole('button', { name: 'Hapus' }))

      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledWith(
          '/v1/admin/models',
          expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({ action: 'remove', id: 'caffeine/custom-1' }),
          }),
        )
      })
      await waitFor(() => {
        expect(document.querySelector('[data-sonner-toast]')?.textContent).toContain(
          'Model custom caffeine/custom-1 dihapus dari katalog.',
        )
      })
    } finally {
      queryClient.clear()
      fetchSpy.mockRestore()
      vi.restoreAllMocks()
    }
  })
})
