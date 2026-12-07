import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, normalizeList, type ApiError } from '../lib/api'
import {
  adminModelsQueryOptions,
  adminStatusQueryOptions,
  keysQueryOptions,
} from '../lib/queries'
import {
  Badge,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorBox,
  KeyValueSkeleton,
  ListSkeleton,
  PageHeader,
  Skeleton,
  btnDanger,
  btnGhost,
  btnPrimary,
  fmtTime,
  inputCls,
} from '../components/ui'

function is404(e: unknown): boolean {
  return (e as ApiError)?.status === 404
}
function isDisabled(e: unknown): boolean {
  const msg = (e as Error)?.message ?? ''
  return /disabled|not found|404/i.test(msg) && is404(e)
}

export function SettingsPage() {
  const qc = useQueryClient()

  const statusQ = useQuery(adminStatusQueryOptions())
  const modelsQ = useQuery(adminModelsQueryOptions())
  const keysQ = useQuery(keysQueryOptions())

  const adminModels = modelsQ.data ? normalizeList(modelsQ.data) : []
  const keys = keysQ.data ? normalizeList(keysQ.data) : []

  // --- Manajemen model (hide/unhide via /v1/admin/models) ---
  const [modelSearch, setModelSearch] = useState('')
  const [modelMsg, setModelMsg] = useState<string | null>(null)
  const toggleModel = useMutation({
    mutationFn: ({ id, hidden }: { id: string; hidden: boolean }) =>
      api.setModelVisibility(id, hidden),
    onSuccess: (_d, v) => {
      setModelMsg(`Model "${v.id}" ${v.hidden ? 'disembunyikan' : 'ditampilkan kembali'}.`)
      void qc.invalidateQueries({ queryKey: ['admin-models'] })
      void qc.invalidateQueries({ queryKey: ['models'] })
    },
    onError: (e) => setModelMsg(`Gagal mengubah visibilitas model: ${(e as Error).message}`),
  })

  // --- Keys ---
  const [keyName, setKeyName] = useState('')
  const [keyBudget, setKeyBudget] = useState('')
  const [newKeyPlain, setNewKeyPlain] = useState<string | null>(null)
  const [keyMsg, setKeyMsg] = useState<string | null>(null)
  // Dialog konfirmasi untuk aksi destruktif (bukan window.confirm).
  const [pendingDelete, setPendingDelete] = useState<{ id: number; name: string } | null>(null)
  const createKey = useMutation({
    mutationFn: () => api.createKey(keyName.trim(), Number(keyBudget) || 0, 0),
    onSuccess: (d) => {
      setNewKeyPlain(d.key)
      setKeyName('')
      setKeyBudget('')
      setKeyMsg(`Key "${d.name}" dibuat — salin sekarang, plaintext hanya tampil sekali.`)
      void qc.invalidateQueries({ queryKey: ['keys'] })
    },
    onError: (e) => setKeyMsg(`Gagal membuat key: ${(e as Error).message}`),
  })
  // DELETE /v1/keys/{id} revokes the key: the row stays listed with a
  // revoked badge, so the single removal action is labeled Revoke.
  const deleteKey = useMutation({
    mutationFn: (id: number) => api.deleteKey(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['keys'] }),
    onError: (e) => setKeyMsg(`Gagal me-revoke key: ${(e as Error).message}`),
  })

  const status = statusQ.data
  const statusEntries = status
    ? Object.entries(status).filter(([k]) => !['object'].includes(k))
    : []

  return (
    <div className="space-y-4">
      <PageHeader
        title="Settings"
        description="Status server, visibilitas model, dan API key tenant."
      />

      {/* Status server */}
      <Card title="Status server">
        {statusQ.isPending ? (
          <KeyValueSkeleton rows={6} cols={3} />
        ) : statusQ.isError ? (
          is404(statusQ.error) ? (
            <p className="text-sm text-muted">
              Status server belum bisa dimuat dari server ini (HTTP 404). Bagian ini
              akan aktif setelah backend mendukungnya.
            </p>
          ) : (
            <ErrorBox error={statusQ.error} onRetry={() => statusQ.refetch()} />
          )
        ) : statusEntries.length === 0 ? (
          <EmptyState title="Status kosong" hint="Server mengembalikan status kosong. Coba refresh halaman ini." />
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-border pb-3">
              <span className="text-[13px] text-muted">Versi</span>
              <span className="font-mono text-sm font-medium text-ink">
                {status?.version ?? '—'}
              </span>
              {status?.commit && (
                <span className="font-mono text-xs text-faint">
                  commit {status.commit.slice(0, 7)}
                </span>
              )}
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
              {statusEntries.map(([k, v]) => (
                <div key={k}>
                  <dt className="text-muted capitalize">{k.replaceAll('_', ' ')}</dt>
                  <dd className="mt-0.5 font-mono text-xs break-all">
                    {typeof v === 'boolean' ? (v ? 'Ya' : 'Tidak') : String(v ?? '—')}
                  </dd>
                </div>
              ))}
            </dl>
          </>
        )}
      </Card>

      {/* Manajemen model (hide/unhide) */}
      <Card title="Manajemen model" subtitle="Sembunyikan atau tampilkan model di katalog">
        {modelsQ.isPending ? (
          <div className="space-y-3">
            <Skeleton className="h-9 max-w-xs" />
            <ListSkeleton rows={5} />
          </div>
        ) : modelsQ.isError ? (
          is404(modelsQ.error) ? (
            <p className="text-sm text-muted">
              Manajemen model belum bisa dimuat dari server ini (HTTP 404).
            </p>
          ) : (
            <ErrorBox error={modelsQ.error} onRetry={() => modelsQ.refetch()} />
          )
        ) : adminModels.length === 0 ? (
          <EmptyState title="Tidak ada model" hint="Periksa konfigurasi provider di server." />
        ) : (
          <>
            <input
              value={modelSearch}
              onChange={(e) => setModelSearch(e.target.value)}
              placeholder="Cari model…"
              className={`${inputCls} mb-3 max-w-xs`}
            />
            <ul className="max-h-96 space-y-2 overflow-y-auto pr-1">
              {adminModels
                .filter((m) => m.id.toLowerCase().includes(modelSearch.toLowerCase()))
                .map((m) => (
                  <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-bg px-3 py-2.5">
                    <div className="min-w-0">
                      <p className="font-mono text-[12.5px] break-all">{m.id}</p>
                      <p className="mt-0.5 text-[11.5px] text-muted">
                        {m.hidden ? (
                          <Badge tone="warning">tersembunyi</Badge>
                        ) : (
                          <Badge tone="success">tampil</Badge>
                        )}
                        {m.owned_by ? <span className="ml-2 font-mono">{m.owned_by}</span> : null}
                      </p>
                    </div>
                    <button
                      onClick={() => toggleModel.mutate({ id: m.id, hidden: !m.hidden })}
                      disabled={toggleModel.isPending}
                      className={m.hidden ? btnPrimary : btnGhost}
                    >
                      {m.hidden ? 'Tampilkan' : 'Sembunyikan'}
                    </button>
                  </li>
                ))}
            </ul>
            {adminModels.filter((m) => m.id.toLowerCase().includes(modelSearch.toLowerCase())).length === 0 && (
              <p className="py-4 text-center text-sm text-muted">Tidak ada model yang cocok dengan pencarian.</p>
            )}
            {modelMsg && <p className="mt-3 text-sm text-muted">{modelMsg}</p>}
          </>
        )}
      </Card>

      {/* Tenant keys */}
      <Card title="API key tenant" subtitle="Hanya aktif bila keys-db dinyalakan di server">
        {keysQ.isPending ? (
          <ListSkeleton rows={3} />
        ) : keysQ.isError ? (
          isDisabled(keysQ.error) ? (
            <p className="text-sm text-muted">
              Keys-db tidak aktif di server ini — manajemen API key tenant tidak tersedia.
              Aktifkan keys-db di server untuk memakai fitur ini.
            </p>
          ) : (
            <ErrorBox error={keysQ.error} onRetry={() => keysQ.refetch()} />
          )
        ) : (
          <>
            {keys.length === 0 ? (
              <EmptyState title="Belum ada API key tenant" />
            ) : (
              <ul className="space-y-2">
                {keys.map((k) => (
                  <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-bg px-3 py-2.5">
                    <div className="text-[13px]">
                      <span className="font-medium">{k.name}</span>{' '}
                      <span className="font-mono text-[11.5px] text-muted">{k.prefix}…</span>{' '}
                      {k.revoked_at ? <Badge tone="warning">revoked</Badge> : <Badge tone="success">aktif</Badge>}
                      <p className="mt-0.5 text-[11.5px] text-muted">
                        Dibuat {fmtTime(k.created_at)}, budget ${k.budget_usd}, limit {k.limit_token || '—'} token
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() => setPendingDelete({ id: k.id, name: k.name })}
                        disabled={deleteKey.isPending}
                        className={btnDanger}
                      >
                        Revoke
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {newKeyPlain && (
              <div className="mt-3 rounded-xl border border-warning/40 bg-warning-soft px-3 py-2.5">
                <p className="text-sm font-medium text-warning">Key baru (hanya tampil sekali):</p>
                <p className="mt-1 font-mono text-sm break-all select-all">{newKeyPlain}</p>
                <button onClick={() => setNewKeyPlain(null)} className={`${btnGhost} mt-2`}>Sudah disalin</button>
              </div>
            )}
            <form
              className="mt-4 flex flex-wrap items-end gap-2 border-t border-border pt-4"
              onSubmit={(e) => {
                e.preventDefault()
                if (keyName.trim()) createKey.mutate()
              }}
            >
              <label className="block text-sm font-medium">
                Nama key
                <input value={keyName} onChange={(e) => setKeyName(e.target.value)} placeholder="mis. tim-backend" className={`${inputCls} mt-1`} />
              </label>
              <label className="block text-sm font-medium">
                Budget (USD/bulan)
                <input type="number" min={0} step={0.01} value={keyBudget} onChange={(e) => setKeyBudget(e.target.value)} placeholder="0 = tanpa batas" className={`${inputCls} mt-1`} />
              </label>
              <button type="submit" disabled={createKey.isPending || !keyName.trim()} className={btnPrimary}>
                {createKey.isPending ? 'Membuat…' : 'Buat key'}
              </button>
            </form>
            {keyMsg && <p className="mt-2 text-sm text-muted">{keyMsg}</p>}
          </>
        )}
      </Card>

      <ConfirmDialog
        open={pendingDelete !== null}
        title={`Revoke key "${pendingDelete?.name ?? ''}"?`}
        description="Key tenant akan langsung tidak bisa dipakai. Tindakan ini tidak bisa dibatalkan."
        confirmLabel="Revoke"
        busy={deleteKey.isPending}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) deleteKey.mutate(pendingDelete.id)
          setPendingDelete(null)
        }}
      />
    </div>
  )
}
