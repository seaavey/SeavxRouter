import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, normalizeCombos, normalizeList, type ApiError } from '../lib/api'
import {
  adminCombosQueryOptions,
  adminModelsQueryOptions,
  adminStatusQueryOptions,
  keysQueryOptions,
} from '../lib/queries'
import { Badge, Card, EmptyState, ErrorBox, Spinner, btnDanger, btnGhost, btnPrimary, fmtTime, inputCls } from '../components/ui'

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
  const combosQ = useQuery(adminCombosQueryOptions())
  const modelsQ = useQuery(adminModelsQueryOptions())
  const keysQ = useQuery(keysQueryOptions())

  const combos = normalizeCombos(combosQ.data ?? {})
  const adminModels = modelsQ.data ? normalizeList(modelsQ.data) : []
  const keys = keysQ.data ? normalizeList(keysQ.data) : []

  // --- Combo form ---
  const [comboName, setComboName] = useState('')
  const [comboModels, setComboModels] = useState('')
  const [comboMsg, setComboMsg] = useState<string | null>(null)
  const createCombo = useMutation({
    mutationFn: () => api.createCombo(comboName.trim(), comboModels.split('\n').map((s) => s.trim()).filter(Boolean)),
    onSuccess: () => {
      setComboMsg(`Combo "${comboName.trim()}" disimpan.`)
      setComboName('')
      setComboModels('')
      void qc.invalidateQueries({ queryKey: ['admin-combos'] })
    },
    onError: (e) => setComboMsg(`Gagal menyimpan combo: ${(e as Error).message}`),
  })
  const deleteCombo = useMutation({
    mutationFn: (name: string) => api.deleteCombo(name),
    onSuccess: (_d, name) => {
      setComboMsg(`Combo "${name}" dihapus.`)
      void qc.invalidateQueries({ queryKey: ['admin-combos'] })
    },
    onError: (e) => setComboMsg(`Gagal menghapus combo: ${(e as Error).message}`),
  })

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
  const deleteKey = useMutation({
    mutationFn: (id: number) => api.deleteKey(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['keys'] }),
    onError: (e) => setKeyMsg(`Gagal menghapus key: ${(e as Error).message}`),
  })
  const revokeKey = useMutation({
    mutationFn: (id: number) => api.patchKey(id, { revoked: true }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['keys'] }),
    onError: (e) => setKeyMsg(`Gagal me-revoke key: ${(e as Error).message}`),
  })

  const status = statusQ.data
  const statusEntries = status
    ? Object.entries(status).filter(([k]) => !['object'].includes(k))
    : []

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Settings</h1>
        <p className="text-sm text-muted">Status server, combo model, hidden model, dan API key tenant.</p>
      </div>

      {/* Status server */}
      <Card title="Status server" subtitle="Dari GET /v1/admin/status">
        {statusQ.isPending ? (
          <Spinner />
        ) : statusQ.isError ? (
          is404(statusQ.error) ? (
            <p className="text-sm text-muted">
              Endpoint <span className="font-mono">GET /v1/admin/status</span> belum tersedia di
              server ini (HTTP 404). Bagian ini akan aktif setelah backend menyediakan endpoint admin.
            </p>
          ) : (
            <ErrorBox error={statusQ.error} onRetry={() => statusQ.refetch()} />
          )
        ) : statusEntries.length === 0 ? (
          <EmptyState title="Status kosong" hint="Server mengembalikan status kosong. Refresh halaman ini, atau periksa endpoint /v1/admin/status di server." />
        ) : (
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
        )}
      </Card>

      {/* Combos */}
      <Card title="Combo model" subtitle="Map nama combo ke daftar model (GET/POST/DELETE /v1/admin/combos)">
        {combosQ.isPending ? (
          <Spinner />
        ) : combosQ.isError ? (
          is404(combosQ.error) ? (
            <p className="text-sm text-muted">
              Endpoint <span className="font-mono">/v1/admin/combos</span> belum tersedia di server ini (HTTP 404).
            </p>
          ) : (
            <ErrorBox error={combosQ.error} onRetry={() => combosQ.refetch()} />
          )
        ) : Object.keys(combos).length === 0 ? (
          <EmptyState title="Belum ada combo" hint="Buat combo pertama di bawah." />
        ) : (
          <ul className="space-y-2">
            {Object.entries(combos).map(([name, models]) => (
              <li key={name} className="flex flex-wrap items-start justify-between gap-2 rounded-xl bg-surface px-3 py-2.5">
                <div>
                  <p className="font-mono text-sm font-medium">{name}</p>
                  <p className="mt-0.5 font-mono text-xs text-muted break-all">{models.join(', ')}</p>
                </div>
                <button
                  onClick={() => {
                    if (window.confirm(`Hapus combo "${name}"?`)) deleteCombo.mutate(name)
                  }}
                  disabled={deleteCombo.isPending}
                  className={btnDanger}
                >
                  Hapus
                </button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="mt-4 space-y-3 border-t border-border pt-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (comboName.trim() && comboModels.trim()) createCombo.mutate()
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-medium">
              Nama combo
              <input value={comboName} onChange={(e) => setComboName(e.target.value)} placeholder="mis. coding" className={`${inputCls} mt-1 font-mono`} />
            </label>
            <label className="block text-sm font-medium">
              Model (satu per baris)
              <textarea value={comboModels} onChange={(e) => setComboModels(e.target.value)} rows={3} placeholder="Satu model per baris, format provider/model" className={`${inputCls} mt-1 resize-y font-mono`} />
            </label>
          </div>
          <button type="submit" disabled={createCombo.isPending || !comboName.trim() || !comboModels.trim()} className={btnPrimary}>
            {createCombo.isPending ? 'Menyimpan…' : 'Simpan combo'}
          </button>
          {comboMsg && <p className="text-sm text-muted">{comboMsg}</p>}
        </form>
      </Card>

      {/* Manajemen model (hide/unhide) */}
      <Card title="Manajemen model" subtitle="Sembunyikan / tampilkan model dari /v1/models (GET + POST /v1/admin/models, action hide/unhide)">
        {modelsQ.isPending ? (
          <Spinner />
        ) : modelsQ.isError ? (
          is404(modelsQ.error) ? (
            <p className="text-sm text-muted">
              Endpoint <span className="font-mono">/v1/admin/models</span> belum tersedia di server ini (HTTP 404).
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
                  <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface px-3 py-2.5">
                    <div className="min-w-0">
                      <p className="font-mono text-sm break-all">{m.id}</p>
                      <p className="mt-0.5 text-xs text-muted">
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
      <Card title="API key tenant" subtitle="Manajemen /v1/keys — hanya bila keys-db aktif di server">
        {keysQ.isPending ? (
          <Spinner />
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
                  <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface px-3 py-2.5">
                    <div className="text-sm">
                      <span className="font-medium">{k.name}</span>{' '}
                      <span className="font-mono text-xs text-muted">{k.prefix}…</span>{' '}
                      {k.revoked_at ? <Badge tone="warning">revoked</Badge> : <Badge tone="success">aktif</Badge>}
                      <p className="mt-0.5 text-xs text-muted">
                        Dibuat {fmtTime(k.created_at)}, budget ${k.budget_usd}, limit {k.limit_token || '—'} token
                      </p>
                    </div>
                    <div className="flex gap-2">
                      {!k.revoked_at && (
                        <button onClick={() => revokeKey.mutate(k.id)} disabled={revokeKey.isPending} className={btnGhost}>
                          Revoke
                        </button>
                      )}
                      <button
                        onClick={() => {
                          if (window.confirm(`Hapus key "${k.name}"?`)) deleteKey.mutate(k.id)
                        }}
                        disabled={deleteKey.isPending}
                        className={btnDanger}
                      >
                        Hapus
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
    </div>
  )
}
