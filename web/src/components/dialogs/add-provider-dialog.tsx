import { useEffect, useId, useRef, useState } from 'react'
import { ApiError, apiFetch } from '../../lib/api'
import { ResponsiveDialog, btnDanger, btnGhost, btnPrimary, inputCls } from '../ui'

export interface CustomProviderInput {
  name: string
  baseUrl: string
  apiKey: string
  type: 'openai' | 'anthropic'
}

export interface CustomProviderResult {
  name: string
  base_url: string
  models: string[]
  model_count: number
  note?: string
  restart_required: boolean
}

const EMPTY: CustomProviderInput = { name: '', baseUrl: '', apiKey: '', type: 'openai' }

/** Validasi ringan di klien: nama + base URL. Validasi key dilakukan server. */
function validate(v: CustomProviderInput): Partial<Record<keyof CustomProviderInput, string>> {
  const errors: Partial<Record<keyof CustomProviderInput, string>> = {}
  if (!v.name.trim()) errors.name = 'Provider name is required.'
  if (!v.baseUrl.trim()) {
    errors.baseUrl = 'Base URL is required.'
  } else {
    try {
      const u = new URL(v.baseUrl.trim())
      if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        errors.baseUrl = 'Use an http:// or https:// URL.'
      }
    } catch {
      errors.baseUrl = 'Invalid URL format, e.g. https://api.example.com/v1'
    }
  }
  if (!v.apiKey.trim()) errors.apiKey = 'API key is required.'
  return errors
}

/**
 * Form tambah provider custom. Dialog responsif: modal di laptop, drawer di
 * mobile. Saat disubmit, server memverifikasi API key (daftar model + satu chat
 * kecil). Key yang gagal tidak disimpan; yang lolos ditulis ke auth.jsonc.
 */
export function AddProviderDialog({
  open,
  onClose,
  onAdded,
}: {
  open: boolean
  onClose: () => void
  onAdded?: (result: CustomProviderResult) => void
}) {
  const [value, setValue] = useState<CustomProviderInput>(EMPTY)
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const [result, setResult] = useState<CustomProviderResult | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const nameId = useId()
  const urlId = useId()
  const keyId = useId()
  const typeId = useId()

  // Reset form tiap kali dialog dibuka; batalkan request yang masih jalan saat ditutup.
  useEffect(() => {
    if (open) {
      setValue(EMPTY)
      setTouched(false)
      setBusy(false)
      setServerError(null)
      setResult(null)
      return
    }
    abortRef.current?.abort()
  }, [open])

  const errors = validate(value)
  const hasErrors = Object.keys(errors).length > 0

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setTouched(true)
    setServerError(null)
    if (hasErrors) return

    setBusy(true)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      const res = await apiFetch<CustomProviderResult>('/v1/admin/providers', {
        method: 'POST',
        body: JSON.stringify({
          name: value.name.trim(),
          base_url: value.baseUrl.trim(),
          api_key: value.apiKey.trim(),
          type: value.type,
        }),
        signal: ctrl.signal,
      })
      setResult(res)
      onAdded?.(res)
    } catch (err) {
      if (ctrl.signal.aborted) return
      setServerError(
        err instanceof ApiError ? err.message : 'Something went wrong while verifying the API key.',
      )
    } finally {
      if (!ctrl.signal.aborted) setBusy(false)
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
      title={result ? 'Provider Added' : 'Add Custom Provider'}
      description={
        result
          ? 'API key verified. The provider is active after the server restarts.'
          : 'Connect an OpenAI- or Anthropic-compatible endpoint.'
      }
      size="md"
      footer={
        result ? (
          <button type="button" onClick={close} className={btnPrimary}>
            Done
          </button>
        ) : (
          <>
            <button type="button" onClick={close} className={btnGhost} disabled={busy}>
              Cancel
            </button>
            <button
              type="submit"
              form="add-provider-form"
              className={btnPrimary}
              disabled={busy}
            >
              {busy ? (
                <>
                  <span
                    aria-hidden="true"
                    className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white"
                  />
                  Verifying…
                </>
              ) : (
                'Verify & Add'
              )}
            </button>
          </>
        )
      }
    >
      {result ? (
        <ProviderResult result={result} />
      ) : (
        <form id="add-provider-form" onSubmit={submit} noValidate className="space-y-3">
          {serverError && (
            <div role="alert" className={`${btnDanger} h-auto w-full justify-start py-2 text-left whitespace-normal`}>
              <span>{serverError}</span>
            </div>
          )}
        <div>
          <label htmlFor={nameId} className="mb-1 block text-[12px] font-medium text-ink">
            Provider name
          </label>
          <input
            id={nameId}
            data-autofocus
            name="provider-name"
            autoComplete="off"
            spellCheck={false}
            value={value.name}
            onChange={(e) => setValue((v) => ({ ...v, name: e.target.value }))}
            placeholder="e.g. my-openai…"
            aria-invalid={touched && !!errors.name}
            aria-describedby={touched && errors.name ? `${nameId}-err` : undefined}
            className={inputCls}
          />
          {touched && errors.name && (
            <p id={`${nameId}-err`} className="mt-1 text-[12px] text-danger" role="alert">
              {errors.name}
            </p>
          )}
        </div>

        <div>
          <label htmlFor={urlId} className="mb-1 block text-[12px] font-medium text-ink">
            Base URL
          </label>
          <input
            id={urlId}
            name="base-url"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            value={value.baseUrl}
            onChange={(e) => setValue((v) => ({ ...v, baseUrl: e.target.value }))}
            placeholder="https://api.example.com/v1…"
            aria-invalid={touched && !!errors.baseUrl}
            aria-describedby={touched && errors.baseUrl ? `${urlId}-err` : undefined}
            className={inputCls}
          />
          {touched && errors.baseUrl && (
            <p id={`${urlId}-err`} className="mt-1 text-[12px] text-danger" role="alert">
              {errors.baseUrl}
            </p>
          )}
        </div>

        <div>
          <label htmlFor={keyId} className="mb-1 block text-[12px] font-medium text-ink">
            API key
          </label>
          <input
            id={keyId}
            name="api-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={value.apiKey}
            onChange={(e) => setValue((v) => ({ ...v, apiKey: e.target.value }))}
            placeholder="sk-…"
            aria-invalid={touched && !!errors.apiKey}
            aria-describedby={touched && errors.apiKey ? `${keyId}-err` : undefined}
            className={inputCls}
          />
          {touched && errors.apiKey ? (
            <p id={`${keyId}-err`} className="mt-1 text-[12px] text-danger" role="alert">
              {errors.apiKey}
            </p>
          ) : (
            <p className="mt-1 text-[11.5px] text-faint">
              Verified against the endpoint before saving. Not sent to any third party.
            </p>
          )}
        </div>

        <fieldset>
          <legend className="mb-1.5 text-[12px] font-medium text-ink">API type</legend>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { value: 'openai', label: 'OpenAI-compatible' },
                { value: 'anthropic', label: 'Anthropic-compatible' },
              ] as const
            ).map((opt) => {
              const active = value.type === opt.value
              return (
                <label
                  key={opt.value}
                  className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-[13px] transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${
                    active
                      ? 'border-accent bg-accent-soft text-ink'
                      : 'border-border bg-surface text-muted hover:border-border-strong hover:text-ink'
                  }`}
                >
                  <input
                    type="radio"
                    name={typeId}
                    value={opt.value}
                    checked={active}
                    onChange={() => setValue((v) => ({ ...v, type: opt.value }))}
                    className="h-3.5 w-3.5 shrink-0 accent-[var(--color-accent)]"
                  />
                  <span className="min-w-0 truncate">{opt.label}</span>
                </label>
              )
            })}
          </div>
        </fieldset>
      </form>
      )}
    </ResponsiveDialog>
  )
}

/** Ringkasan setelah provider terverifikasi. */
function ProviderResult({ result }: { result: CustomProviderResult }) {
  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-success/25 bg-success-soft px-3 py-2.5 text-[12.5px] text-success">
        <p className="font-medium">
          {result.model_count} models found and the key passed a chat test.
        </p>
        {result.note && <p className="mt-0.5 text-muted">{result.note}</p>}
      </div>
      <dl className="grid grid-cols-1 gap-2 text-[12px] sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-muted">Provider</dt>
          <dd className="mt-0.5 truncate font-mono text-ink">{result.name}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted">Base URL</dt>
          <dd className="mt-0.5 truncate font-mono text-ink" title={result.base_url}>
            {result.base_url}
          </dd>
        </div>
      </dl>
      {result.models.length > 0 && (
        <div className="min-w-0">
          <p className="mb-1 text-[12px] font-medium text-ink">Available models</p>
          <ul className="max-h-40 overflow-y-auto overscroll-contain rounded-lg border border-border bg-bg p-2 font-mono text-[11.5px] text-muted">
            {result.models.slice(0, 50).map((m) => (
              <li key={m} className="truncate py-0.5" title={m}>
                {m}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-[12px] text-muted">
        Restart the server to activate this provider, then use models as{' '}
        <span className="font-mono text-ink">{result.name}/&lt;model&gt;</span>.
      </p>
    </div>
  )
}
