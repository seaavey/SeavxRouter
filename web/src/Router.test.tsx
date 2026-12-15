// Route smoke test: the app renders with the real router; with no server,
// the /v1/quota probe fails at the network level (status 0), so Layout +
// Dashboard still render with the connection banner instead of the
// LockScreen. The probe runs first and shows a loading screen until it
// settles, so navigation is awaited.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { createAppRouter } from './Router'
import { AuthProvider } from './contexts/AuthProvider'
import { SonnerProvider } from './contexts/SonnerProvider'
import { ThemeProvider } from './contexts/ThemeProvider'

// Each case mounts a fresh router. Without unmounting, the old React
// tree stays alive and schedules renders after the jsdom environment is
// torn down, surfacing "window is not defined" as an uncaught error (the
// suite exits non-zero even when every test passes). The URL is also
// reset between cases.
afterEach(() => {
  cleanup()
  window.history.pushState({}, '', '/admin/')
})

describe('router (smoke)', () => {
  it('renders the page navigation and the Dashboard title', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    // The router uses the /admin basepath (the panel is served under
    // /admin/), so test history must start there — at '/' nothing matches.
    // A search param in the URL must not clear Dashboard's active state.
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
    window.history.pushState({}, '', '/admin/not-a-page')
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

    await screen.findByRole('heading', { name: 'Page not found' })
    expect(screen.getByText('/admin/not-a-page')).toBeTruthy()
    expect(
      screen.getByRole('link', { name: 'Back to dashboard' }).getAttribute('href'),
    ).toBe('/admin/')
    queryClient.clear()
  }, 30_000)
})
