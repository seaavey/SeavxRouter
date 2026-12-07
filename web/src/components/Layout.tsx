import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Link, Outlet, useRouterState } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Box,
  ChartColumn,
  FlaskConical,
  KeyRound,
  Layers,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Route,
  ScrollText,
  Server,
  Settings,
  Sun,
  X,
  type LucideIcon,
} from 'lucide-react'
import { adminStatusQueryOptions } from '@/lib/queries'
import { formatProviderName } from '@/lib/providers'
import useAdmin from '@/hooks/useAdmin'
import useAuth from '@/hooks/useAuth'
import useTheme from '@/hooks/useTheme'
import { Input, Label } from '@/components/ui'

// Navigasi dikelompokkan menurut pekerjaan, sesuai alur operasional:
// ringkasan -> kelola konfigurasi -> observasi -> sistem.
const NAV_GROUPS: {
  label: string
  items: { to: string; label: string; icon: LucideIcon }[]
}[] = [
  { label: 'Overview', items: [{ to: '/', label: 'Dashboard', icon: LayoutDashboard }] },
  {
    label: 'Management',
    items: [
      { to: '/providers', label: 'Providers', icon: Server },
      { to: '/models', label: 'Models', icon: Box },
      { to: '/combo', label: 'Combo', icon: Layers },
      { to: '/playground', label: 'Playground', icon: FlaskConical },
    ],
  },
  {
    label: 'Observability',
    items: [
      { to: '/logs', label: 'Logs', icon: ScrollText },
      { to: '/usage', label: 'Usage', icon: ChartColumn },
    ],
  },
  {
    label: 'System',
    items: [
      { to: '/keys', label: 'API Keys', icon: KeyRound },
      { to: '/audit', label: 'Audit', icon: ListChecks },
      { to: '/settings', label: 'Settings', icon: Settings },
    ],
  },
]

const GITHUB_URL = 'https://github.com/seaavey/SeavxRouter'

const PAGE_TITLES: { path: string; title: string }[] = [
  { path: '/providers', title: 'Providers' },
  { path: '/models', title: 'Models' },
  { path: '/combo', title: 'Combo' },
  { path: '/playground', title: 'Playground' },
  { path: '/logs', title: 'Logs' },
  { path: '/usage', title: 'Usage' },
  { path: '/audit', title: 'Audit' },
  { path: '/settings', title: 'Settings' },
  { path: '/keys', title: 'API Keys' },
]

export function Layout({ connectionError }: { connectionError: boolean }) {
  const { isDark, toggleTheme } = useTheme()
  const { isAdmin, logout } = useAdmin()
  const qc = useQueryClient()
  const statusQ = useQuery(adminStatusQueryOptions())
  const version = statusQ.data?.version
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [mobileNav, setMobileNav] = useState(false)
  const menuButtonRef = useRef<HTMLButtonElement | null>(null)

  const pageTitle =
    PAGE_TITLES.find((p) => pathname === p.path || pathname.startsWith(`${p.path}/`))?.title ??
    'Dashboard'

  // Halaman detail provider (/providers/$name): nama provider jadi segmen
  // terakhir di header, diformat sama seperti nama di tabel Providers.
  const providerSegment = pathname.startsWith('/providers/')
    ? pathname.slice('/providers/'.length).split('/')[0]
    : ''
  let providerName = ''
  if (providerSegment) {
    try {
      providerName = formatProviderName(decodeURIComponent(providerSegment))
    } catch {
      providerName = formatProviderName(providerSegment)
    }
  }

  const lock = () => {
    logout()
    qc.clear()
  }

  const closeMobileNav = useCallback(() => {
    setMobileNav(false)
    menuButtonRef.current?.focus()
  }, [])

  useEffect(() => {
    if (!mobileNav) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMobileNav()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [mobileNav])

  const nav = (
    <nav aria-label="Navigasi utama" className="flex flex-col gap-4 px-2 py-3">
      {NAV_GROUPS.map((group) => (
        <div key={group.label}>
          <p className="px-2 pb-1 text-[11px] font-medium text-faint">{group.label}</p>
          <ul className="flex flex-col gap-0.5">
            {group.items.map((item) => (
              <li key={item.to}>
                <Link
                  to={item.to}
                  preload="intent"
                  // Search param (mis. ?range=24h) tidak boleh membuat link
                  // dianggap tidak aktif; sub-route detail tetap aktif.
                  activeOptions={{ exact: item.to === '/', includeSearch: false }}
                  activeProps={{
                    className:
                      'flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] font-medium bg-surface-2 text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none',
                  }}
                  inactiveProps={{
                    className:
                      'flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] font-medium text-muted hover:bg-surface-2/70 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none',
                  }}
                  onClick={() => setMobileNav(false)}
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] font-medium focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                >
                  <item.icon size={15} aria-hidden="true" className="shrink-0 opacity-80" />
                  <span>{item.label}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  )

  const sidebarFooter = (
    <div className="border-t border-border px-3 py-3 text-[11px] text-faint">
      <a
        href={GITHUB_URL}
        target="_blank"
        rel="noopener noreferrer"
        title="SeavxRouter di GitHub (buka tab baru)"
        aria-label="SeavxRouter di GitHub (buka tab baru)"
        className="rounded-sm hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        SeavxRouter{' '}
        <span className="font-mono text-muted">
          {version ? `v${version.replace(/^v/, '')}` : '—'}
        </span>
      </a>
    </div>
  )

  return (
    <div className="min-h-screen bg-bg text-ink lg:flex">
      <aside
        aria-hidden={!sidebarOpen}
        inert={!sidebarOpen}
        className={`hidden shrink-0 self-start overflow-hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:transition-[width] lg:duration-300 lg:ease-out motion-reduce:transition-none ${
          sidebarOpen ? 'w-60 border-r border-border' : 'w-0'
        }`}
      >
        {/* Lebar isi tetap supaya tidak ter-reflow selama animasi lebar. */}
        <div className="flex h-full w-60 shrink-0 flex-col">
          <div className="flex h-14 items-center gap-2.5 border-b border-border px-4">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-ink text-bg">
              <Route size={15} aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <p className="truncate text-[13px] font-semibold tracking-tight">SeavxRouter</p>
              <p className="text-[11px] text-faint">Admin panel</p>
            </span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">{nav}</div>
          {sidebarFooter}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 border-b border-border bg-bg">
          <div className="flex h-14 items-center gap-2 px-4 sm:px-6">
            <button
              ref={menuButtonRef}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface text-ink hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none lg:hidden"
              onClick={() => setMobileNav((v) => !v)}
              aria-expanded={mobileNav}
              aria-controls="mobile-nav"
              aria-label="Menu navigasi"
            >
              <Menu size={16} aria-hidden="true" />
            </button>
            <button
              className="hidden h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface text-muted hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none lg:flex"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-expanded={sidebarOpen}
              aria-label={sidebarOpen ? 'Sembunyikan navigasi' : 'Tampilkan navigasi'}
              title={sidebarOpen ? 'Sembunyikan navigasi' : 'Tampilkan navigasi'}
            >
              {sidebarOpen ? (
                <PanelLeftClose size={16} aria-hidden="true" />
              ) : (
                <PanelLeftOpen size={16} aria-hidden="true" />
              )}
            </button>
            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center text-[13px]">
              <ol className="flex min-w-0 items-center gap-1.5">
                <li className="hidden text-faint lg:block">SeavxRouter</li>
                <li aria-hidden="true" className="hidden text-faint lg:block">
                  /
                </li>
                <li className="min-w-0">
                  {providerName ? (
                    <Link
                      to="/providers"
                      // Exact saja: di halaman detail link ini bukan halaman
                      // aktif (TanStack kalau tidak exact memberi aria-current).
                      activeOptions={{ exact: true }}
                      className="block truncate text-faint hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                    >
                      {pageTitle}
                    </Link>
                  ) : (
                    <span className="block truncate font-medium text-ink">{pageTitle}</span>
                  )}
                </li>
                {providerName && (
                  <>
                    <li aria-hidden="true" className="text-faint">
                      /
                    </li>
                    <li aria-current="page" className="min-w-0">
                      <span className="block truncate font-medium text-ink">{providerName}</span>
                    </li>
                  </>
                )}
              </ol>
            </nav>
            <div className="ml-auto flex items-center gap-1.5">
              <button
                onClick={toggleTheme}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                title={isDark ? 'Mode terang' : 'Mode gelap'}
                aria-label={isDark ? 'Mode terang' : 'Mode gelap'}
              >
                {isDark ? (
                  <Sun size={15} aria-hidden="true" />
                ) : (
                  <Moon size={15} aria-hidden="true" />
                )}
              </button>
              {isAdmin && (
                <button
                  onClick={lock}
                  className="flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-[13px] font-medium text-ink transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                >
                  <LogOut size={14} aria-hidden="true" />
                  Keluar
                </button>
              )}
            </div>
          </div>
          {connectionError && (
            <div className="border-t border-danger/25 bg-danger-soft px-4 py-1.5 text-[12px] text-danger sm:px-6">
              Tidak dapat terhubung ke server — pastikan seavxrouter berjalan di
              127.0.0.1:20128. Data di bawah mungkin kosong atau kedaluwarsa.
            </div>
          )}
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
          <Outlet />
        </main>
      </div>

      {/* Sheet navigasi mobile */}
      {mobileNav && (
        <div
          className="fixed inset-0 z-20 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigasi"
        >
          <button
            aria-label="Tutup navigasi"
            className="absolute inset-0 bg-black/40"
            onClick={closeMobileNav}
          />
          <div
            id="mobile-nav"
            className="absolute inset-y-0 left-0 flex w-72 flex-col bg-bg shadow-xl"
          >
            <div className="flex h-14 items-center justify-between border-b border-border px-4">
              <span className="flex items-center gap-2.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-ink text-bg">
                  <Route size={15} aria-hidden="true" />
                </span>
                <p className="text-[13px] font-semibold tracking-tight">SeavxRouter</p>
              </span>
              <button
                onClick={closeMobileNav}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface text-muted hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                aria-label="Tutup navigasi"
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">{nav}</div>
            {sidebarFooter}
          </div>
        </div>
      )}
    </div>
  )
}

export function LockScreen({ error, onUnlock }: { error?: string; onUnlock: () => void }) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const { login } = useAuth()
  const qc = useQueryClient()
  const inputId = useId()

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!value.trim()) return
    setBusy(true)
    login(value)
    await qc.invalidateQueries({ queryKey: ['probe'] })
    setBusy(false)
    onUnlock()
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-4">
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-xl border border-border bg-surface p-6"
      >
        <div className="mb-5 flex h-8 w-8 items-center justify-center rounded-md bg-ink text-bg">
          <Route size={16} aria-hidden="true" />
        </div>
        <h1 className="text-[15px] font-semibold">SeavxRouter Admin</h1>
        <p className="mt-1 text-[13px] text-muted">
          Server meminta master API key. Masukkan kunci untuk melanjutkan.
        </p>
        {error && (
          <p className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger">
            {error}
          </p>
        )}
        <div className="mt-4">
          <Label htmlFor={inputId} className="text-[13px]">Master API key</Label>
          <Input
            id={inputId}
            type="password"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="sk-…"
            autoComplete="off"
            className="font-mono"
          />
        </div>
        <button
          type="submit"
          disabled={busy || !value.trim()}
          className="mt-4 w-full rounded-lg bg-accent px-4 py-2 text-[13px] font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          {busy ? 'Memeriksa…' : 'Masuk'}
        </button>
        <p className="mt-3 text-[11.5px] text-faint">
          Kunci hanya disimpan di localStorage browser ini dan dikirim sebagai
          header <span className="font-mono">Authorization: Bearer</span> ke server
          yang sama.
        </p>
      </form>
    </div>
  )
}
