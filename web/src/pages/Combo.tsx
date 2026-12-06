import { useId, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Pencil, Plus, RotateCcw, Search, Trash2 } from 'lucide-react'
import { api, normalizeCombos, type ApiError, type ModelItem } from '../lib/api'
import { moveMember } from '../lib/combos'
import { adminCombosQueryOptions, modelsQueryOptions } from '../lib/queries'
import { ModelPicker } from '../components/ModelPicker'
import {
  Badge,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorBox,
  ListSkeleton,
  PageHeader,
  ResponsiveDialog,
  btnDanger,
  btnGhost,
  btnIcon,
  btnPrimary,
  inputCls,
} from '../components/ui'

/**
 * Manajemen combo model: daftar combo beserta anggotanya, urutan anggota
 * sebagai prioritas fallback (ditahan lokal sampai "Simpan urutan"), serta
 * buat/edit/hapus. Form combo pindah ke sini dari Settings.
 */
export function ComboPage() {
  const qc = useQueryClient()
  const combosQ = useQuery(adminCombosQueryOptions())
  const modelsQ = useQuery(modelsQueryOptions())

  const combos = useMemo(() => normalizeCombos(combosQ.data ?? {}), [combosQ.data])
  const names = useMemo(
    () => Object.keys(combos).sort((a, b) => a.localeCompare(b)),
    [combos],
  )
  const models = modelsQ.data?.data ?? []

  const [search, setSearch] = useState('')
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return names
    return names.filter(
      (name) =>
        name.includes(q) || (combos[name] ?? []).some((m) => m.toLowerCase().includes(q)),
    )
  }, [names, combos, search])

  // Urutan lokal per combo: panah naik/turun mengisi draft, tombol Simpan
  // mengirim seluruh daftar anggota sekaligus (urutan = prioritas fallback).
  const [drafts, setDrafts] = useState<Record<string, string[]>>({})
  const [dialog, setDialog] = useState<
    { mode: 'create' } | { mode: 'edit'; name: string } | null
  >(null)
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  const clearDraft = (name: string) =>
    setDrafts((d) => {
      if (!(name in d)) return d
      const next = { ...d }
      delete next[name]
      return next
    })

  const saveOrder = useMutation({
    mutationFn: (v: { name: string; models: string[] }) =>
      api.updateCombo(v.name, { models: v.models }),
    onSuccess: (_d, v) => {
      // Draft sengaja tidak langsung dihapus: list menunggu data baru dari
      // server, jadi urutan yang baru disimpan tetap tampil sampai refetch
      // selesai (dirty hilang sendiri saat draft === data server).
      void qc.invalidateQueries({ queryKey: ['admin-combos'] })
      setMsg(`Urutan prioritas "${v.name}" disimpan.`)
    },
    onError: (e) => setMsg(`Gagal menyimpan urutan: ${(e as Error).message}`),
  })

  const removeCombo = useMutation({
    mutationFn: (name: string) => api.deleteCombo(name),
    onSuccess: (_d, name) => {
      clearDraft(name)
      void qc.invalidateQueries({ queryKey: ['admin-combos'] })
      setMsg(`Combo "${name}" dihapus.`)
    },
    onError: (e) => setMsg(`Gagal menghapus combo: ${(e as Error).message}`),
  })

  const move = (name: string, index: number, delta: -1 | 1) => {
    setDrafts((d) => {
      const current = d[name] ?? combos[name] ?? []
      const next = moveMember(current, index, delta)
      return next === current ? d : { ...d, [name]: next }
    })
  }

  const combosUnavailable =
    combosQ.isError && [404, 503].includes((combosQ.error as ApiError)?.status ?? 0)

  return (
    <div className="space-y-4">
      <PageHeader
        title="Combo"
        description="Gabungkan beberapa model ke satu nama; urutan anggota menentukan prioritas fallback."
        actions={
          <button
            type="button"
            onClick={() => setDialog({ mode: 'create' })}
            className={btnPrimary}
          >
            <Plus size={14} aria-hidden="true" />
            Buat combo
          </button>
        }
      />

      {msg && (
        <p className="rounded-lg border border-border bg-surface px-3 py-2 text-[12.5px] text-muted">
          {msg}
        </p>
      )}

      <Card
        title="Daftar combo"
        subtitle={`${names.length} combo terdaftar`}
        bodyClassName="!px-0 !py-0"
      >
        <div className="border-b border-border px-4 py-2.5">
          <div className="relative max-w-sm">
            <Search
              size={13}
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-faint"
            />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari combo atau model…"
              aria-label="Cari combo"
              className={`${inputCls} pl-7`}
            />
          </div>
        </div>

        {combosQ.isPending ? (
          <div className="px-4 py-3">
            <ListSkeleton rows={4} />
          </div>
        ) : combosQ.isError ? (
          <div className="px-4 py-3">
            {combosUnavailable ? (
              <p className="text-[13px] text-muted">
                Combo belum tersedia di server ini. Pastikan tabel combo dikonfigurasi di
                server.
              </p>
            ) : (
              <ErrorBox error={combosQ.error} onRetry={() => combosQ.refetch()} />
            )}
          </div>
        ) : names.length === 0 ? (
          <div className="px-4 py-3">
            <EmptyState
              title="Belum ada combo"
              hint="Buat combo pertama lewat tombol di atas: beri nama, lalu pilih model anggotanya."
            />
          </div>
        ) : filtered.length === 0 ? (
          <p className="px-4 py-6 text-center text-[12px] text-muted">
            Tidak ada combo yang cocok dengan “{search}”.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {filtered.map((name) => {
              const serverModels = combos[name] ?? []
              const order = drafts[name] ?? serverModels
              const dirty =
                drafts[name] !== undefined &&
                drafts[name].join('\n') !== serverModels.join('\n')
              const savingThis =
                saveOrder.isPending && saveOrder.variables?.name === name
              return (
                <li key={name} className="px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-mono text-[13px] font-medium text-ink">{name}</p>
                        <Badge>
                          {serverModels.length} model
                        </Badge>
                        {dirty && <Badge tone="warning">urutan belum disimpan</Badge>}
                      </div>
                      <p className="text-[11px] text-faint">combo/{name}</p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDialog({ mode: 'edit', name })}
                        className={btnGhost}
                      >
                        <Pencil size={12} aria-hidden="true" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDelete(name)}
                        className={btnDanger}
                      >
                        <Trash2 size={12} aria-hidden="true" />
                        Hapus
                      </button>
                    </div>
                  </div>

                  <ol className="mt-2 space-y-1">
                    {order.map((m, i) => (
                      <li
                        key={`${m}-${i}`}
                        className="flex items-center gap-2 rounded-md border border-border bg-bg px-2 py-1"
                      >
                        <span className="w-5 shrink-0 text-right text-[11px] text-faint tabular-nums">
                          {i + 1}
                        </span>
                        <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink" title={m}>
                          {m}
                        </span>
                        {i === 0 && order.length > 1 && (
                          <span className="hidden shrink-0 text-[10.5px] text-faint sm:inline">
                            prioritas utama
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => move(name, i, -1)}
                          disabled={i === 0 || savingThis}
                          aria-label={`Naikkan prioritas ${m}`}
                          title="Naikkan prioritas"
                          className={btnIcon}
                        >
                          <ArrowUp size={12} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => move(name, i, 1)}
                          disabled={i === order.length - 1 || savingThis}
                          aria-label={`Turunkan prioritas ${m}`}
                          title="Turunkan prioritas"
                          className={btnIcon}
                        >
                          <ArrowDown size={12} aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ol>

                  {dirty && (
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => saveOrder.mutate({ name, models: order })}
                        disabled={savingThis}
                        className={btnPrimary}
                      >
                        {savingThis ? 'Menyimpan…' : 'Simpan urutan'}
                      </button>
                      <button
                        type="button"
                        onClick={() => clearDraft(name)}
                        disabled={savingThis}
                        className={btnGhost}
                      >
                        <RotateCcw size={12} aria-hidden="true" />
                        Batal
                      </button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </Card>

      {dialog && (
        <ComboDialog
          key={dialog.mode === 'edit' ? `edit-${dialog.name}` : 'create'}
          initial={
            dialog.mode === 'edit'
              ? { name: dialog.name, models: combos[dialog.name] ?? [] }
              : null
          }
          models={models}
          onClose={() => setDialog(null)}
          onSaved={(message, oldName) => {
            if (oldName) clearDraft(oldName)
            void qc.invalidateQueries({ queryKey: ['admin-combos'] })
            setMsg(message)
          }}
        />
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title={`Hapus combo "${pendingDelete ?? ''}"?`}
        description="Combo akan dihapus dari konfigurasi. Tindakan ini tidak bisa dibatalkan."
        busy={removeCombo.isPending}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) removeCombo.mutate(pendingDelete)
          setPendingDelete(null)
        }}
      />
    </div>
  )
}

/**
 * Dialog buat/edit combo. `initial` null = buat baru; selain itu edit combo
 * yang sudah ada (nama dan/atau anggota). Ditutup setelah server membalas.
 */
function ComboDialog({
  initial,
  models,
  onClose,
  onSaved,
}: {
  initial: { name: string; models: string[] } | null
  models: ModelItem[]
  onClose: () => void
  onSaved: (message: string, oldName?: string) => void
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [members, setMembers] = useState<string[]>(initial?.models ?? [])
  const [error, setError] = useState<string | null>(null)
  const formId = useId()

  const save = useMutation({
    mutationFn: (v: { name: string; models: string[] }) =>
      initial
        ? api.updateCombo(initial.name, v)
        : api.createCombo(v.name, v.models),
    onSuccess: (_d, v) => {
      onSaved(
        initial ? `Combo "${v.name}" diperbarui.` : `Combo "${v.name}" disimpan.`,
        initial?.name,
      )
      onClose()
    },
    onError: (e) => setError((e as Error).message),
  })

  const canSubmit = name.trim() !== '' && members.length > 0 && !save.isPending

  return (
    <ResponsiveDialog
      open
      onClose={onClose}
      title={initial ? `Edit combo ${initial.name}` : 'Buat combo baru'}
      description={
        initial
          ? 'Ubah nama dan/atau anggota combo. Urutan anggota di sini juga menentukan prioritas.'
          : 'Beri nama combo, lalu pilih model anggotanya dari katalog.'
      }
      footer={
        <>
          <button type="button" onClick={onClose} disabled={save.isPending} className={btnGhost}>
            Batal
          </button>
          <button type="submit" form={formId} disabled={!canSubmit} className={btnPrimary}>
            {save.isPending ? 'Menyimpan…' : initial ? 'Simpan perubahan' : 'Buat combo'}
          </button>
        </>
      }
    >
      <form
        id={formId}
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (!canSubmit) return
          setError(null)
          save.mutate({ name: name.trim(), models: members })
        }}
      >
        <label className="block text-[13px] font-medium text-ink">
          Nama combo
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="mis. coding"
            autoComplete="off"
            data-autofocus
            className={`${inputCls} mt-1 font-mono`}
          />
          <span className="mt-1 block text-[11px] font-normal text-faint">
            Huruf kecil, angka, _ atau -; diawali huruf.
          </span>
        </label>
        <div className="block text-[13px] font-medium text-ink">
          Model anggota
          <div className="mt-1">
            <ModelPicker value={members} onChange={setMembers} models={models} />
          </div>
          <span className="mt-1 block text-[11px] font-normal text-faint">
            Urutan chip = prioritas fallback. Ketik untuk mencari di katalog, klik saran
            untuk memilih, atau Enter untuk menambah ketikan apa adanya.
          </span>
        </div>
        {error && (
          <p className="rounded-md bg-danger-soft px-2.5 py-1.5 text-[12px] text-danger">{error}</p>
        )}
      </form>
    </ResponsiveDialog>
  )
}
