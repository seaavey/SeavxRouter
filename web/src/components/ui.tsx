import type { ReactNode } from 'react'
import { ApiError } from '../lib/api'

export function fmtNum(n: number | undefined | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return '—'
  return new Intl.NumberFormat('id-ID').format(n)
}
export function fmtUsd(n: number | undefined | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return '—'
  return `$${n.toFixed(4)}`
}
export function fmtBytes(n: number | undefined | null): string {
  if (n === undefined || n === null) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(2)} MB`
}
export function fmtTime(ts: string | undefined | null): string {
  if (!ts) return '—'
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ts
  return d.toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
}

export function Card({ title, subtitle, actions, children, className = '' }: {
  title?: string
  subtitle?: string
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`rounded-2xl border border-border bg-bg ${className}`}>
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-2 border-b border-border px-5 py-4">
          <div>
            {title && <h2 className="text-base font-semibold text-ink">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
          </div>
          {actions}
        </header>
      )}
      <div className="px-5 py-4">{children}</div>
    </section>
  )
}

export function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl border border-border bg-bg px-5 py-4">
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-1 truncate text-2xl font-semibold tracking-tight text-ink" title={value}>
        {value}
      </p>
      {hint && <p className="mt-0.5 truncate text-xs text-faint">{hint}</p>}
    </div>
  )
}

export function Badge({ tone = 'neutral', children }: {
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'accent'
  children: ReactNode
}) {
  const tones: Record<string, string> = {
    neutral: 'bg-surface-2 text-muted',
    success: 'bg-success-soft text-success',
    warning: 'bg-warning-soft text-warning',
    danger: 'bg-danger-soft text-danger',
    accent: 'bg-accent-soft text-accent',
  }
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${tones[tone]}`}>
      {children}
    </span>
  )
}

export function StatusBadge({ status }: { status: string }) {
  const s = status.toLowerCase()
  if (s === 'ready' || s === 'ok' || s === 'active') return <Badge tone="success">{status}</Badge>
  if (s === 'limited' || s === 'revoked') return <Badge tone="warning">{status}</Badge>
  if (s.includes('error') || s.includes('fail')) return <Badge tone="danger">{status}</Badge>
  return <Badge>{status}</Badge>
}

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const err = error as ApiError | Error | undefined
  const status = (err as ApiError)?.status
  const msg = err?.message ?? 'Terjadi kesalahan.'
  const isMissing =
    status === 404 && /admin|not found|disabled/i.test(msg)
  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-muted">
      <p className="font-medium text-ink">
        {status === 0
          ? 'Tidak dapat terhubung ke server'
          : isMissing
            ? 'Endpoint belum tersedia'
            : `Gagal memuat data${status ? ` (HTTP ${status})` : ''}`}
      </p>
      <p className="mt-1">{msg}</p>
      {onRetry && (
        <button
          onClick={onRetry}
          className="mt-2 rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-hover"
        >
          Coba lagi
        </button>
      )}
    </div>
  )
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-dashed border-border px-4 py-8 text-center">
      <p className="font-medium text-ink">{title}</p>
      {hint && <p className="mt-1 text-sm text-muted">{hint}</p>}
    </div>
  )
}

export function Spinner({ label = 'Memuat…' }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 py-8 text-sm text-muted" role="status">
      <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-border border-t-accent" />
      {label}
    </div>
  )
}

export const inputCls =
  'w-full rounded-xl border border-border bg-bg px-3 py-2 text-sm text-ink placeholder:text-faint outline-none focus:border-accent focus:ring-2 focus:ring-accent-soft'
export const btnPrimary =
  'rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'
export const btnGhost =
  'rounded-xl border border-border bg-bg px-3 py-2 text-sm font-medium text-ink hover:bg-surface disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'
export const btnDanger =
  'rounded-xl border border-danger/40 bg-danger-soft px-3 py-1.5 text-sm font-medium text-danger hover:bg-danger-soft disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-danger focus-visible:outline-none'
