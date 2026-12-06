// Definisi route dipisah dari bootstrap (main.tsx) supaya route tree bisa
// diimpor test tanpa menjalankan createRoot. Routing berbasis kode
// (bukan file-based): router plugin + generated route tree sengaja tidak
// dipakai agar build tetap satu langkah `bun run build` tanpa codegen.
import { Link, createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { Layout, LockScreen } from './components/Layout'
import { DashboardPage } from './pages/Dashboard'
import { ProvidersPage } from './pages/Providers'
import { ModelsPage } from './pages/Models'
import { PlaygroundPage } from './pages/Playground'
import { LogsPage } from './pages/Logs'
import { SettingsPage } from './pages/Settings'
import { probeQueryOptions, type UsageRange } from './lib/queries'
import type { ApiError } from './lib/api'

const RANGES: UsageRange[] = ['24h', '7d', '30d']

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
  const probe = useQuery(probeQueryOptions())
  const status = (probe.error as ApiError | undefined)?.status
  const locked = probe.isError && (status === 401 || status === 403)
  const connectionError = probe.isError && status === 0

  if (locked) {
    return (
      <LockScreen
        error="Master API key tidak valid atau belum dimasukkan."
        onUnlock={() => void probe.refetch()}
      />
    )
  }
  return <Layout connectionError={connectionError} />
}

export const rootRoute = createRootRoute({ component: Root })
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
export const modelsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/models',
  component: ModelsPage,
})
export const playgroundRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/playground',
  component: PlaygroundPage,
})
export const logsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/logs',
  component: LogsPage,
})
export const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  component: SettingsPage,
})

export const routeTree = rootRoute.addChildren([
  indexRoute,
  providersRoute,
  modelsRoute,
  playgroundRoute,
  logsRoute,
  settingsRoute,
])

export const router = createRouter({
  routeTree,
  // Panel disajikan di /admin/ (lihat internal/webui + server.go), jadi
  // semua rute hidup di bawah basepath itu. Tanpa basepath, pemuatan
  // langsung /admin/* jatuh ke NotFound karena pathname tidak cocok '/'.
  basepath: '/admin',
  defaultNotFoundComponent: NotFound,
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
