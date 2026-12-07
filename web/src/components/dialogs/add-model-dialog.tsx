import { useEffect, useId, useRef, useState } from 'react'
import { ApiError, api } from '../../lib/api'
import { ResponsiveDialog, btnDanger, btnGhost, btnPrimary, inputCls } from '../ui'

/**
 * Dialog tambah model custom untuk satu provider: ID yang dimasukkan adalah
 * ID bare persis seperti yang dikenal endpoint chat upstream provider itu.
 * Server menyimpannya di registri custom-models dan langsung melayani ID
 * penuhnya ("provider/<bare>") tanpa menunggu katalog upstream mencantumkannya.
 */
export function AddModelDialog({
  open,
  providerName,
  onClose,
  onAdded,
}: {
  open: boolean
  providerName: string
  onClose: () => void
  onAdded?: (fullId: string) => void
}) {
  const [modelId, setModelId] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const [resultId, setResultId] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const modelIdFieldId = useId()

  // Reset form tiap kali dialog dibuka; batalkan request yang masih jalan saat ditutup.
  useEffect(() => {
    if (open) {
      setModelId('')
      setTouched(false)
      setBusy(false)
      setServerError(null)
      setResultId(null)
      return
    }
    abortRef.current?.abort()
  }, [open])

  const bare = modelId.trim()
  const fullId = bare ? `${providerName}/${bare}` : ''
  const error = !bare
    ? 'Model ID wajib diisi.'
    : /\s/.test(bare)
      ? 'Model ID tidak boleh mengandung spasi.'
      : bare.startsWith('/') || bare.endsWith('/')
        ? 'Model ID tidak boleh diawali atau diakhiri "/".'
        : undefined

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setTouched(true)
    setServerError(null)
    if (error) return

    setBusy(true)
    try {
      const res = await api.addCustomModel(fullId)
      setResultId(res.id || fullId)
      onAdded?.(res.id || fullId)
    } catch (err) {
      setServerError(
        err instanceof ApiError ? err.message : 'Gagal menambahkan model custom.',
      )
    } finally {
      setBusy(false)
    }
  }

  const close = () => {
    abortRef.current?.abort()
    onClose()
  }

  return (
    <ResponsiveDialog
      open={open}
      onClose={close}
      title={resultId ? 'Model Custom Ditambahkan' : 'Tambah Model Custom'}
      description={
        resultId
          ? 'Model langsung masuk katalog dan tabel Models, tanpa restart server.'
          : `Daftarkan model untuk provider ${providerName} yang tidak tercantum di katalog upstream-nya.`
      }
      size="md"
      footer={
        resultId ? (
          <button type="button" onClick={close} className={btnPrimary}>
            Selesai
          </button>
        ) : (
          <>
            <button type="button" onClick={close} className={btnGhost} disabled={busy}>
              Batal
            </button>
            <button
              type="submit"
              form="add-model-form"
              className={btnPrimary}
              disabled={busy}
            >
              {busy ? 'Menambahkan…' : 'Tambah Model'}
            </button>
          </>
        )
      }
    >
      {resultId ? (
        <div className="space-y-3">
          <div className="rounded-lg border border-success/25 bg-success-soft px-3 py-2.5 text-[12.5px] text-success">
            <p className="font-medium break-all">{resultId}</p>
            <p className="mt-0.5 text-muted">
              Tersimpan di registri custom-models server dan bisa disembunyikan seperti
              model biasa dari tabel Models.
            </p>
          </div>
        </div>
      ) : (
        <form id="add-model-form" onSubmit={submit} noValidate className="space-y-3">
          {serverError && (
            <div
              role="alert"
              className={`${btnDanger} h-auto w-full justify-start py-2 text-left whitespace-normal`}
            >
              <span>{serverError}</span>
            </div>
          )}

          <div>
            <span className="mb-1 block text-[12px] font-medium text-ink">Provider</span>
            <p className="rounded-lg border border-border bg-surface-2/60 px-2.5 py-1.5 font-mono text-[13px] text-ink">
              {providerName}
            </p>
          </div>

          <div>
            <label htmlFor={modelIdFieldId} className="mb-1 block text-[12px] font-medium text-ink">
              Model ID
            </label>
            <input
              id={modelIdFieldId}
              data-autofocus
              name="model-id"
              autoComplete="off"
              spellCheck={false}
              value={modelId}
              onChange={(e) => setModelId(e.target.value)}
              placeholder="mis. gpt-4o-custom…"
              aria-invalid={touched && !!error}
              aria-describedby={
                touched && error ? `${modelIdFieldId}-err` : `${modelIdFieldId}-hint`
              }
              className={`${inputCls} font-mono`}
            />
            {touched && error ? (
              <p id={`${modelIdFieldId}-err`} className="mt-1 text-[12px] text-danger" role="alert">
                {error}
              </p>
            ) : (
              <p id={`${modelIdFieldId}-hint`} className="mt-1 text-[11.5px] text-faint">
                ID bare persis seperti yang dikenal endpoint upstream. Boleh mengandung
                "/" bila upstream memang memakai bentuk itu.
              </p>
            )}
          </div>

          <div className="min-w-0">
            <p className="mb-1 text-[12px] font-medium text-ink">Hasil</p>
            <p className="truncate rounded-lg border border-border bg-bg px-2.5 py-1.5 font-mono text-[12.5px] text-muted" title={fullId || undefined}>
              {fullId || `${providerName}/<model>`}
            </p>
            <p className="mt-1 text-[11.5px] text-faint">
              Model ini tetap akan gagal kalau upstream menolaknya saat chat — pastikan
              provider benar-benar melayani ID tersebut.
            </p>
          </div>
        </form>
      )}
    </ResponsiveDialog>
  )
}
