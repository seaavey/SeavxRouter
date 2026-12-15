import { useEffect, useId, useRef, useState } from 'react'
import { ApiError } from '@/lib/apiClient'
import { api } from '@/lib/apiEndpoints'
import { Button, Input, Label, ResponsiveDialog } from '@/components/ui'
import useSonner from '@/hooks/useSonner'

/**
 * Dialog tambah model custom untuk satu provider: ID yang dimasukkan adalah
 * ID bare persis seperti yang dikenal endpoint chat upstream provider itu.
 * Server menyimpannya di registri custom-models dan langsung melayani ID
 * penuhnya ("provider/<bare>") tanpa menunggu katalog upstream mencantumkannya.
 */
export default function AddModelDialog({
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
  const [resultId, setResultId] = useState<string | null>(null)
  const { toast } = useSonner()
  const abortRef = useRef<AbortController | null>(null)
  const modelIdFieldId = useId()

  // Reset form tiap kali dialog dibuka; batalkan request yang masih jalan saat ditutup.
  useEffect(() => {
    if (open) {
      setModelId('')
      setTouched(false)
      setBusy(false)
      setResultId(null)
      return
    }
    abortRef.current?.abort()
  }, [open])

  const bare = modelId.trim()
  const fullId = bare ? `${providerName}/${bare}` : ''
  const error = !bare
    ? 'Model ID is required.'
    : /\s/.test(bare)
      ? 'Model ID must not contain spaces.'
      : bare.startsWith('/') || bare.endsWith('/')
        ? 'Model ID must not start or end with "/".'
        : undefined

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setTouched(true)
    if (error) return

    setBusy(true)
    try {
      const res = await api.addCustomModel(fullId)
      setResultId(res.id || fullId)
      onAdded?.(res.id || fullId)
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.message : 'Failed to add the custom model.',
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
      title={resultId ? 'Custom Model Added' : 'Add Custom Model'}
      description={
        resultId
          ? 'The model goes straight into the catalog and the Models table, with no server restart needed.'
          : `Register a model for provider ${providerName} that isn't listed in its upstream catalog.`
      }
      size="md"
      footer={
        resultId ? (
          <Button onClick={close}>
            Done
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="add-model-form"
              disabled={busy}
            >
              {busy ? 'Adding…' : 'Add Model'}
            </Button>
          </>
        )
      }
    >
      {resultId ? (
        <div className="space-y-3">
          <div className="rounded-lg border border-success/25 bg-success-soft px-3 py-2.5 text-[12.5px] text-success">
            <p className="font-medium break-all">{resultId}</p>
            <p className="mt-0.5 text-muted">
              Saved in the server's custom-models registry; it can be hidden like
              any other model from the Models table.
            </p>
          </div>
        </div>
      ) : (
        <form id="add-model-form" onSubmit={submit} noValidate className="space-y-3">
          <div>
            <span className="mb-1 block text-[12px] font-medium text-ink">Provider</span>
            <p className="rounded-lg border border-border bg-surface-2/60 px-2.5 py-1.5 font-mono text-[13px] text-ink">
              {providerName}
            </p>
          </div>

          <div>
            <Label htmlFor={modelIdFieldId}>Model ID</Label>
            <Input
              id={modelIdFieldId}
              data-autofocus
              name="model-id"
              autoComplete="off"
              spellCheck={false}
              value={modelId}
              onChange={(e) => setModelId(e.target.value)}
              placeholder="e.g. gpt-4o-custom…"
              aria-invalid={touched && !!error}
              aria-describedby={
                touched && error ? `${modelIdFieldId}-err` : `${modelIdFieldId}-hint`
              }
              className="font-mono"
            />
            {touched && error ? (
              <p id={`${modelIdFieldId}-err`} className="mt-1 text-[12px] text-danger" role="alert">
                {error}
              </p>
            ) : (
              <p id={`${modelIdFieldId}-hint`} className="mt-1 text-[11.5px] text-faint">
                The bare ID exactly as the upstream endpoint knows it. It may contain
                "/" if the upstream really uses that form.
              </p>
            )}
          </div>

          <div className="min-w-0">
            <p className="mb-1 text-[12px] font-medium text-ink">Result</p>
            <p className="truncate rounded-lg border border-border bg-bg px-2.5 py-1.5 font-mono text-[12.5px] text-muted" title={fullId || undefined}>
              {fullId || `${providerName}/<model>`}
            </p>
            <p className="mt-1 text-[11.5px] text-faint">
              This model will still fail if the upstream rejects it during chat — make sure
              the provider actually serves this ID.
            </p>
          </div>
        </form>
      )}
    </ResponsiveDialog>
  )
}
