// Route definitions live apart from the bootstrap (Main.tsx) so tests can
// import the route tree without running createRoot. Routing is code-based
// (not file-based): the router plugin + generated route tree are
// deliberately unused so the build stays a single `bun run build` step
// with no codegen. Every page except the dashboard uses React.lazy so
// Vite code-splits each page into its own chunk, downloaded on first
// visit. Layout wraps <Outlet /> in <Suspense> as the fallback while a
// page chunk loads.
import { lazy } from 'react'
import { createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import Layout from './components/Layout'
import LockScreen from './components/LockScreen'
import { Spinner } from './components/ui'
import DashboardPage from './pages/dashboard/DashboardPage'
import PageNotFound from './components/PageNotFound'
import { probeQueryOptions, type UsageRange } from './lib/queries'
import useAuth from './hooks/useAuth'
import type { ApiError } from '@/lib/apiClient'
import { parseModelsSearch, type ModelsSearch } from './pages/models/modelsFilters'
import { parseLogsSearch, type LogsSearch } from './pages/logs/logFilters'
import { parseUsageSearch, type UsageSearch } from './pages/usage/usageFilters'

const RANGES: UsageRange[] = ['24h', '7d', '30d']

// Lazy-loaded pages: Vite builds a separate chunk per page.
const ProvidersPage = lazy(() => import('./pages/providers/ProvidersPage'))
const ProviderDetailPage = lazy(() => import('./pages/provider-detail/ProviderDetailPage'))
const ComboPage = lazy(() => import('./pages/combo/ComboPage'))
const LogsPage = lazy(() => import('./pages/logs/LogsPage'))
const LogDetailPage = lazy(() => import('./pages/logs/LogDetailPage'))
const SettingsPage = lazy(() => import('./pages/settings/SettingsPage'))
const KeysPage = lazy(() => import('./pages/keys/KeysPage'))
const ModelsPage = lazy(() => import('./pages/models/ModelsPage'))
const UsagePage = lazy(() => import('./pages/usage/UsagePage'))
const AuditPage = lazy(() => import('./pages/audit/AuditPage'))

export function Root() {
  // Probe: /v1/quota needs the master key when the server uses an api-key.
  // 401/403 -> show the lock screen; network error -> banner in Layout.
  // The probe also fires with no credential stored (that is how an
  // auth-free server is detected), so the red banner is only shown when a
  // stored credential was actually rejected — a first visit must not look
  // like a failed login.
  const { isAuthenticated } = useAuth()
  const probe = useQuery(probeQueryOptions())
  const status = (probe.error as ApiError | undefined)?.status
  const locked = probe.isError && (status === 401 || status === 403)
  const connectionError = probe.isError && status === 0

  // While the probe is in flight, render a loading screen instead of the
  // Layout: the Dashboard would otherwise fire its queries without a
  // credential and collect a 401 for each of them before the probe even
  // resolves. The probe itself is the only unauthenticated request.
  if (probe.isPending) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg px-4">
        <Spinner label="Loading admin panel…" />
      </div>
    )
  }

  if (locked) {
    return (
      <LockScreen
        error={
          isAuthenticated
            ? "The master API key is invalid or has not been entered."
            : undefined
        }
        onUnlock={() => void probe.refetch()}
      />
    )
  }
  return <Layout connectionError={connectionError} />
}

export const rootRoute = createRootRoute({ component: Root })

// The dashboard is the landing page: keep it static for a fast first load.
export const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  // The dashboard range lives in a search param so it can be shared by
  // URL. Optional in the type: without the param, Dashboard uses '7d'.
  validateSearch: (search: Record<string, unknown>): { range?: UsageRange } => ({
    range: RANGES.includes(search.range as UsageRange)
      ? (search.range as UsageRange)
      : undefined,
  }),
  component: DashboardPage,
})

export const providersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/providers',
  component: ProvidersPage,
})

export const providerDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/providers/$name',
  component: ProviderDetailPage,
})

export const comboRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/combo',
  component: ComboPage,
})

// Log table filters live in search params (?q=&provider=&status=&range=)
// so they can be shared by URL and survive a refresh.
export const logsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/logs',
  validateSearch: (search: Record<string, unknown>): LogsSearch =>
    parseLogsSearch(search),
  component: LogsPage,
})

// A single log's detail opens by URL (/admin/logs/<id>) so links from the
// dashboard/notifications land straight on it. Table filters ride along
// in search params so the back button restores the same list.
export const logDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/logs/$id',
  validateSearch: (search: Record<string, unknown>): LogsSearch =>
    parseLogsSearch(search),
  component: LogDetailPage,
})

export const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  component: SettingsPage,
})

// Tenant keys are managed on their own page (/admin/keys), not a Settings
// section — that page only lists/edits/revokes tenant keys.
export const keysRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/keys',
  component: KeysPage,
})

export const modelsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/models',
  validateSearch: (search: Record<string, unknown>): ModelsSearch =>
    parseModelsSearch(search),
  component: ModelsPage,
})

// Range and grouping live in the URL (?range=7d&groupBy=provider) so the
// view survives refresh and is restored by browser back/forward.
export const usageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/usage',
  validateSearch: (search: Record<string, unknown>): UsageSearch =>
    parseUsageSearch(search),
  component: UsagePage,
})

export const auditRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/audit',
  component: AuditPage,
})

export const routeTree = rootRoute.addChildren([
  indexRoute,
  providersRoute,
  providerDetailRoute,
  comboRoute,
  logsRoute,
  logDetailRoute,
  settingsRoute,
  keysRoute,
  modelsRoute,
  usageRoute,
  auditRoute,
])

// Factory so tests can mount a fresh router per case instead of sharing
// the singleton: a second load() on a reused router never resolves when
// the previous mount was unmounted (Vitest hides this via per-file module
// isolation; Bun's single-process runner does not).
export function createAppRouter() {
  return createRouter({
    routeTree,
    // The panel is served under /admin/ (see internal/webui + server.go),
    // so every route lives under that basepath. Without it, loading
    // /admin/* directly falls to NotFound because the pathname never
    // matches '/'.
    basepath: '/admin',
    defaultNotFoundComponent: PageNotFound,
  })
}

export const router = createAppRouter()

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

