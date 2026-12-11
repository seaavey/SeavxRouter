// Definisi route dipisah dari bootstrap (Main.tsx) supaya route tree bisa
// diimpor test tanpa menjalankan createRoot. Routing berbasis kode
// (bukan file-based): router plugin + generated route tree sengaja tidak
// dipakai agar build tetap satu langkah `bun run build` tanpa codegen.
// Semua page selain dashboard pakai React.lazy supaya Vite code-split tiap
// halaman menjadi chunk terpisah yang baru didownload saat diakses. Layout
// membungkus <Outlet /> dengan <Suspense> sebagai fallback saat chunk
// halaman masih dimuat.
import { lazy } from 'react'
import { Link, createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import Layout from './components/Layout'
import LockScreen from './components/LockScreen'
import { Spinner } from './components/ui'
import DashboardPage from './pages/dashboard/DashboardPage'
import { probeQueryOptions, type UsageRange } from './lib/queries'
import useAuth from './hooks/useAuth'
import type { ApiError } from '@/lib/apiClient'
import { parseModelsSearch, type ModelsSearch } from './pages/models/modelsFilters'
import { parseLogsSearch, type LogsSearch } from './pages/logs/logFilters'
import { parseUsageSearch, type UsageSearch } from './pages/usage/usageFilters'

const RANGES: UsageRange[] = ['24h', '7d', '30d']

// Halaman yang di-lazy-load: Vite buat chunk terpisah per halaman.
const ProvidersPage = lazy(() => import('./pages/providers/ProvidersPage'))
const ProviderDetailPage = lazy(() => import('./pages/provider-detail/ProviderDetailPage'))
const ComboPage = lazy(() => import('./pages/combo/ComboPage'))
const LogsPage = lazy(() => import('./pages/logs/LogsPage'))
const LogDetailPage = lazy(() => import('./pages/logs/LogDetailPage'))
const SettingsPage = lazy(() => import('./pages/settings/SettingsPage'))
const KeysPage = lazy(() => import('./pages/keys/KeysPage'))
const ModelsPage = lazy(() => import('./pages/models/ModelsPage'))
const PlaygroundPage = lazy(() => import('./pages/playground/PlaygroundPage'))
const UsagePage = lazy(() => import('./pages/usage/UsagePage'))
const AuditPage = lazy(() => import('./pages/audit/AuditPage'))

function NotFound() {
  return (
    <div className="space-y-3 py-8">
      <h1 className="text-xl font-semibold tracking-tight">Halaman tidak ditemukan</h1>
      <p className="text-sm text-muted">
        Alamat ini tidak ada di panel admin. Periksa kembali alamatnya, atau kembali
        ke dashboard.
      </p>
      <Link to="/" className="text-sm font-medium text-accent">
        Kembali ke dashboard
      </Link>
    </div>
  )
}

export function Root() {
  // Probe: /v1/quota butuh master key bila server memakai api-key.
  // 401/403 -> tampilkan layar kunci; error jaringan -> banner di Layout.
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
        <Spinner label="Memuat panel admin…" />
      </div>
    )
  }

  if (locked) {
    return (
      <LockScreen
        error={
          isAuthenticated
            ? "Master API key tidak valid atau belum dimasukkan."
            : undefined
        }
        onUnlock={() => void probe.refetch()}
      />
    )
  }
  return <Layout connectionError={connectionError} />
}

export const rootRoute = createRootRoute({ component: Root })

// Dashboard adalah landing: tetap statis supaya muatan awal cepat.
export const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  // Rentang dashboard hidup di search param supaya bisa dibagikan lewat URL.
  // Opsional di tipe: tanpa param, Dashboard memakai '7d'.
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

// Filter tabel log hidup di search param (?q=&provider=&status=&range=)
// supaya bisa dibagikan lewat URL dan tidak hilang saat refresh.
export const logsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/logs',
  validateSearch: (search: Record<string, unknown>): LogsSearch =>
    parseLogsSearch(search),
  component: LogsPage,
})

// Detail satu log bisa dibuka lewat URL (/admin/logs/<id>) supaya link dari
// dashboard/notifikasi bisa membuka halaman detail langsung. Filter tabel
// tetap dibawa di search param agar tombol kembali mengembalikan daftar yang
// sama.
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

// Tenant keys dikelola di halaman tersendiri (/admin/keys), bukan section
// di Settings — halaman ini hanya daftar/edit/revoke key tenant.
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

// ?model= lets the Models page deep-link into a prefilled Playground test.
export const playgroundRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/playground',
  validateSearch: (search: Record<string, unknown>): { model?: string } => ({
    model: typeof search.model === 'string' && search.model !== '' ? search.model : undefined,
  }),
  component: PlaygroundPage,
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
  playgroundRoute,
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
    // Panel disajikan di /admin/ (lihat internal/webui + server.go), jadi
    // semua rute hidup di bawah basepath itu. Tanpa basepath, pemuatan
    // langsung /admin/* jatuh ke NotFound karena pathname tidak cocok '/'.
    basepath: '/admin',
    defaultNotFoundComponent: NotFound,
  })
}

export const router = createAppRouter()

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

