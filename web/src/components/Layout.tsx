import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Outlet } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { setApiKey, useApiKey } from '../lib/api'
import { versionedGet, versionedSet } from '../lib/storage'

// Navigasi dikelompokkan menurut pekerjaan, bukan satu daftar datar:
// ringkasan, kelola konfigurasi, pakai API, dan sistem.
const NAV_GROUPS = [
  { label: 'Ringkasan', items: [{ to: '/', label: 'Dashboard' }] },
  {
    label: 'Kelola',
    items: [
      { to: '/providers', label: 'Providers' },
      { to: '/models', label: 'Models' },
    ],
  },
  {
    label: 'Pakai',
    items: [
      { to: '/playground', label: 'Playground' },
      { to: '/logs', label: 'Logs' },
    ],
  },
  { label: 'Sistem', items: [{ to: '/settings', label: 'Settings' }] },
] as const

const THEME_STORAGE = 'seavx-theme'

export function useDarkMode(): [boolean, () => void] {
  const [dark, setDark] = useState(
    () => versionedGet(THEME_STORAGE) === 'dark',
  )
  const toggle = () => {
    const next = !dark
    setDark(next)
    document.documentElement.classList.toggle('dark', next)
    versionedSet(THEME_STORAGE, next ? 'dark' : 'light')
  }
  return [dark, toggle]
}

export function Layout({ connectionError }: { connectionError: boolean }) {
  const [dark, toggleDark] = useDarkMode()
  const [key] = useApiKey()
  const qc = useQueryClient()
  // Sidebar desktop bisa dilipat (tombol ber-aria-expanded); di layar kecil
  // navigasi yang sama tampil sebagai sheet dengan trigger, Escape, dan
  // fokus kembali ke trigger.
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [mobileNav, setMobileNav] = useState(false)
  const menuButtonRef = useRef<HTMLButtonElement | null>(null)

  const lock = () => {
    setApiKey(null)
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
    <nav aria-label="Navigasi utama" className="flex flex-col gap-4 p-3">
      {NAV_GROUPS.map((group) => (
        <div key={group.label}>
          <p className="px-3 pb-1 text-xs text-faint">{group.label}</p>
          <ul className="flex flex-col gap-1">
            {group.items.map((item) => (
              <li key={item.to}>
                <Link
                  to={item.to}
                  preload="intent"
                  activeOptions={{ exact: item.to === '/' }}
                  activeProps={{
                    className:
                      'block rounded-xl px-3 py-2 text-sm font-semibold bg-accent-soft text-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none',
                  }}
                  inactiveProps={{
                    className:
                      'block rounded-xl px-3 py-2 text-sm font-medium text-muted hover:bg-surface hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none',
                  }}
                  onClick={() => setMobileNav(false)}
                  className="block rounded-xl px-3 py-2 text-sm font-medium focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  )

  return (
    <div className="min-h-screen bg-bg text-ink lg:flex">
      {/* Sidebar desktop — bisa dilipat lewat tombol di topbar. */}
      {sidebarOpen && (
        <aside className="hidden w-60 shrink-0 flex-col border-r border-border bg-surface lg:flex">
          <div className="border-b border-border px-5 py-4">
            <p className="text-base font-semibold tracking-tight">SeavxRouter</p>
            <p className="text-xs text-muted">Admin Panel</p>
          </div>
          <div className="flex-1">{nav}</div>
          <div className="border-t border-border p-4 text-xs text-faint">
            <p>
              API: <span className="font-mono">/v1</span> (same-origin)
            </p>
            <p className="mt-1">Kunci: {key ? 'tersimpan' : 'tidak dipakai'}</p>
          </div>
        </aside>
      )}

      <div className="min-w-0 flex-1">
        {/* Topbar */}
        <header className="sticky top-0 z-10 border-b border-border bg-bg">
          <div className="flex items-center gap-3 px-4 py-3 sm:px-6">
            <button
              ref={menuButtonRef}
              className="rounded-lg border border-border px-2.5 py-2 text-sm focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none lg:hidden"
              onClick={() => setMobileNav((v) => !v)}
              aria-expanded={mobileNav}
              aria-controls="mobile-nav"
              aria-label="Menu navigasi"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                <path
                  d="M2 4h12M2 8h12M2 12h12"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            </button>
            <button
              className="hidden rounded-lg border border-border px-2.5 py-1.5 text-sm focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none lg:block"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-expanded={sidebarOpen}
              aria-label={sidebarOpen ? 'Sembunyikan navigasi' : 'Tampilkan navigasi'}
            >
              {sidebarOpen ? 'Sembunyikan navigasi' : 'Tampilkan navigasi'}
            </button>
            {!sidebarOpen && (
              <p className="hidden text-base font-semibold lg:block">SeavxRouter</p>
            )}
            <p className="text-base font-semibold lg:hidden">SeavxRouter</p>
            <div className="ml-auto flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
                  connectionError
                    ? 'bg-danger-soft text-danger'
                    : 'bg-success-soft text-success'
                }`}
                title={
                  connectionError
                    ? 'Server tidak dapat dijangkau'
                    : 'Terhubung ke server'
                }
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${connectionError ? 'bg-danger' : 'bg-success'}`}
                />
                {connectionError ? 'Server tidak terjangkau' : 'Terhubung'}
              </span>
              <button
                onClick={toggleDark}
                className="rounded-xl border border-border px-3 py-1.5 text-sm focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                title="Mode gelap/terang"
              >
                {dark ? 'Terang' : 'Gelap'}
              </button>
              {key && (
                <button
                  onClick={lock}
                  className="rounded-xl border border-border px-3 py-1.5 text-sm focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                >
                  Keluar
                </button>
              )}
            </div>
          </div>
          {connectionError && (
            <div className="border-t border-danger/30 bg-danger-soft px-4 py-2 text-sm text-danger sm:px-6">
              Tidak dapat terhubung ke server — pastikan seavxrouter berjalan di
              127.0.0.1:20128. Data di bawah mungkin kosong atau kedaluwarsa.
            </div>
          )}
        </header>

        <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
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
            className="absolute inset-y-0 left-0 w-72 overflow-y-auto bg-surface shadow-lg"
          >
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <p className="text-base font-semibold tracking-tight">SeavxRouter</p>
              <button
                onClick={closeMobileNav}
                className="rounded-lg border border-border px-2.5 py-1.5 text-sm focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
              >
                Tutup
              </button>
            </div>
            {nav}
          </div>
        </div>
      )}
    </div>
  )
}

export function LockScreen({ error, onUnlock }: { error?: string; onUnlock: () => void }) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const qc = useQueryClient()

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!value.trim()) return
    setBusy(true)
    setApiKey(value.trim())
    await qc.invalidateQueries({ queryKey: ['probe'] })
    setBusy(false)
    onUnlock()
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface px-4">
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-2xl border border-border bg-bg p-6"
      >
        <h1 className="text-lg font-semibold">SeavxRouter Admin</h1>
        <p className="mt-1 text-sm text-muted">
          Server meminta master API key. Masukkan kunci untuk melanjutkan.
        </p>
        {error && (
          <p className="mt-3 rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
        <label className="mt-4 block text-sm font-medium">
          Master API key
          <input
            type="password"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="sk-…"
            autoComplete="off"
            className="mt-1 w-full rounded-xl border border-border bg-bg px-3 py-2 font-mono text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent-soft"
          />
        </label>
        <button
          type="submit"
          disabled={busy || !value.trim()}
          className="mt-4 w-full rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          {busy ? 'Memeriksa…' : 'Masuk'}
        </button>
        <p className="mt-3 text-xs text-faint">
          Kunci hanya disimpan di localStorage browser ini dan dikirim sebagai
          header <span className="font-mono">Authorization: Bearer</span> ke server
          yang sama.
        </p>
      </form>
    </div>
  )
}
