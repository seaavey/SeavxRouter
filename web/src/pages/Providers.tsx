import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { normalizeList, type AdminProvider } from '../lib/api'
import { adminProvidersQueryOptions, quotaQueryOptions } from '../lib/queries'
import { Card, EmptyState, ErrorBox, Spinner, StatusBadge, fmtTime } from '../components/ui'

export function ProvidersPage() {
  const adminQ = useQuery(adminProvidersQueryOptions())
  const quotaQ = useQuery(quotaQueryOptions())

  const adminProviders = useMemo<AdminProvider[]>(() => {
    if (!adminQ.data) return []
    return normalizeList(adminQ.data)
  }, [adminQ.data])

  // Gabungkan: admin (jenis/base URL/jumlah model) + quota (status per akun).
  // Hanya nama yang benar-benar dilaporkan salah satu sumber yang tampil —
  // tidak ada daftar kerangka dari nama yang dikenal.
  const rows = useMemo(() => {
    const quotaByName = new Map(
      (quotaQ.data?.data ?? []).map((p) => [p.provider, p]),
    )
    const names = new Set<string>([
      ...adminProviders.map((p) => p.name),
      ...quotaByName.keys(),
    ])
    return [...names].sort().map((name) => {
      const admin = adminProviders.find((p) => p.name === name)
      const quota = quotaByName.get(name)
      return { name, admin, quota }
    })
  }, [adminProviders, quotaQ.data])

  const adminMissing = adminQ.isError && (adminQ.error as { status?: number })?.status === 404

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Providers</h1>
        <p className="text-sm text-muted">Provider bawaan dan custom, beserta status akun dan kuotanya.</p>
      </div>

      {adminMissing && (
        <div className="rounded-xl border border-warning/40 bg-warning-soft px-4 py-3 text-sm text-warning">
          Endpoint <span className="font-mono">GET /v1/admin/providers</span> belum tersedia di
          server ini — daftar di bawah hanya dari <span className="font-mono">/v1/quota</span>
          (jenis provider, base URL, dan jumlah model belum bisa ditampilkan).
        </div>
      )}
      {adminQ.isError && !adminMissing && (
        <ErrorBox error={adminQ.error} onRetry={() => adminQ.refetch()} />
      )}

      {quotaQ.isPending && adminQ.isPending ? (
        <Spinner />
      ) : quotaQ.isError ? (
        <ErrorBox error={quotaQ.error} onRetry={() => quotaQ.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState title="Tidak ada provider terkonfigurasi" hint="Periksa auth.jsonc / konfigurasi server." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {rows.map(({ name, admin, quota }) => {
            const accounts = quota?.accounts ?? []
            const adminAccounts = admin?.accounts ?? []
            const modelCount = admin?.model_count ?? admin?.models
            return (
              <Card
                key={name}
                title={name}
                subtitle={
                  admin?.type ?? admin?.kind
                    ? `${admin?.type ?? admin?.kind} provider`
                    : 'Provider'
                }
                actions={
                  quota ? (
                    <StatusBadge
                      status={accounts.some((a) => a.status === 'limited') ? 'limited' : accounts.length ? 'ready' : '—'}
                    />
                  ) : undefined
                }
              >
                <dl className="space-y-2 text-sm">
                  {admin?.base_url && (
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted">Base URL</dt>
                      <dd className="truncate font-mono text-xs">{admin.base_url}</dd>
                    </div>
                  )}
                  {modelCount !== undefined && (
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted">Model</dt>
                      <dd className="font-mono">{modelCount}</dd>
                    </div>
                  )}
                  {(admin?.default_model ?? quota?.default_model) && (
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted">Model default</dt>
                      <dd className="truncate font-mono text-xs">{admin?.default_model ?? quota?.default_model}</dd>
                    </div>
                  )}
                </dl>

                <div className="mt-4">
                  <p className="mb-2 text-xs font-medium text-muted">
                    Akun ({accounts.length || adminAccounts.length || 0})
                  </p>
                  {accounts.length === 0 && adminAccounts.length === 0 ? (
                    <p className="text-sm text-faint">Belum ada akun terdeteksi untuk provider ini.</p>
                  ) : (
                    <ul className="space-y-2">
                      {accounts.map((a, i) => (
                        <li key={i} className="rounded-xl bg-surface px-3 py-2 text-sm">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium">{a.email || a.account_id || 'Akun'}</span>
                            <StatusBadge status={a.status} />
                          </div>
                          <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted">
                            {a.tier && <span>Tier: {a.tier}</span>}
                            {a.project_id && <span className="font-mono">{a.project_id}</span>}
                            {a.access_token_expires_at && (
                              <span>Token berakhir {fmtTime(a.access_token_expires_at)}</span>
                            )}
                            {a.limited_since && (
                              <span className="text-warning">Limited sejak {fmtTime(a.limited_since)}</span>
                            )}
                          </div>
                          {(a.windows ?? []).length > 0 && (
                            <div className="mt-2 space-y-1">
                              {a.windows!.map((w, j) => {
                                const pct =
                                  w.used_percent ?? (w.remaining_percent !== undefined ? 100 - w.remaining_percent : undefined)
                                return (
                                  <div key={j} className="flex items-center gap-2 text-xs">
                                    <span className="w-32 truncate text-muted" title={w.group || w.name}>
                                      {w.group || w.name || 'Kuota'}
                                    </span>
                                    <div className="h-2 flex-1 overflow-hidden rounded bg-surface-2">
                                      <div
                                        className="h-full rounded bg-accent"
                                        style={{ width: `${pct ?? 0}%` }}
                                      />
                                    </div>
                                    <span className="w-10 text-right font-mono">
                                      {pct !== undefined ? `${Math.round(pct)}%` : '—'}
                                    </span>
                                    {w.resets_at && <span className="text-faint">reset {fmtTime(w.resets_at)}</span>}
                                  </div>
                                )
                              })}
                            </div>
                          )}
                        </li>
                      ))}
                      {accounts.length === 0 &&
                        adminAccounts.map((a, i) => (
                          <li key={i} className="rounded-xl bg-surface px-3 py-2 text-sm">
                            <span className="font-medium">{a.email || a.account_id || 'Akun'}</span>
                            {a.status && <span className="ml-2"><StatusBadge status={a.status} /></span>}
                          </li>
                        ))}
                    </ul>
                  )}
                </div>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
