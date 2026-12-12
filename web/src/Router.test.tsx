// Smoke test rute: app dirender dengan router asli; tanpa server, probe
// /v1/quota gagal jaringan (status 0) sehingga Layout + Dashboard tetap
// tampil dengan banner koneksi, bukan LockScreen. Probe berjalan dulu dan
// menampilkan layar loading sampai selesai, jadi navigasi ditunggu.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { createAppRouter } from './Router'
import { AuthProvider } from './contexts/AuthProvider'
import { SonnerProvider } from './contexts/SonnerProvider'
import { ThemeProvider } from './contexts/ThemeProvider'

// Setiap kasus memasang router baru. Tanpa unmount, tree React lama tetap
// hidup dan menjadwalkan render setelah environment jsdom dibuang, yang
// memunculkan "window is not defined" sebagai uncaught error (bikin suite
// exit non-zero walau semua tes lulus). Juga reset URL antar kasus.
afterEach(() => {
  cleanup()
  window.history.pushState({}, '', '/admin/')
})

describe('router (smoke)', () => {
  it('renders the page navigation and the Dashboard title', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    // Router memakai basepath /admin (panel disajikan di /admin/), jadi
    // histori test harus mulai dari sana — di '/' router tidak cocok.
    // Search param di URL tidak boleh mematikan status aktif Dashboard.
    window.history.pushState({}, '', '/admin/?range=24h')
    const router = createAppRouter()
    await router.load()
    render(
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <AuthProvider>
            <RouterProvider router={router} />
          </AuthProvider>
        </ThemeProvider>
      </QueryClientProvider>,
    )

    // The probe shows a loading screen until it resolves; wait for the
    // navigation to appear before asserting on it.
    await screen.findByRole('link', { name: 'Dashboard' })
    for (const label of ['Dashboard', 'Providers', 'Combo', 'Logs', 'Settings']) {
      expect(screen.getByRole('link', { name: label })).toBeTruthy()
    }
    expect(
      screen.getByRole('link', { name: 'Dashboard' }).getAttribute('data-status'),
    ).toBe('active')
    expect(
      (await screen.findByRole('heading', { name: 'Dashboard' })).textContent,
    ).toBe('Dashboard')
    // The tab title follows the route instead of the static index.html one.
    expect(document.title).toBe('Seavx - Dashboard')
    queryClient.clear()
  }, 30_000)

  it('puts the provider name in the title on a provider detail route', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    window.history.pushState({}, '', '/admin/providers/codex')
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

    await screen.findAllByRole('link', { name: 'Providers' })
    expect(document.title).toBe('Seavx - Providers - Codex')
    queryClient.clear()
  }, 30_000)

  it('renders the not-found page with the requested address', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    window.history.pushState({}, '', '/admin/tidak-ada')
    const router = createAppRouter()
    await router.load()
    render(
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <AuthProvider>
            <RouterProvider router={router} />
          </AuthProvider>
        </ThemeProvider>
      </QueryClientProvider>,
    )

    await screen.findByRole('heading', { name: 'Halaman tidak ditemukan' })
    expect(screen.getByText('/admin/tidak-ada')).toBeTruthy()
    expect(
      screen.getByRole('link', { name: 'Kembali ke dashboard' }).getAttribute('href'),
    ).toBe('/admin/')
    queryClient.clear()
  }, 30_000)
})
