import { useEffect, useId, useRef, useState } from 'react'
import { api } from '@/lib/apiEndpoints'
import { ApiError } from '@/lib/apiClient'
import type { CustomProviderResult } from '@/lib/apiTypes'
import { Button, Input, Label, ResponsiveDialog } from '@/components/ui'
import useSonner from '@/hooks/useSonner'

export interface CustomProviderInput {
  name: string
  baseUrl: string
  apiKey: string
  type: 'openai' | 'anthropic'
}

export type { CustomProviderResult }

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
  initial,
}: {
  open: boolean
  onClose: () => void
  onAdded?: (result: CustomProviderResult) => void
  /** Prefill for adding another API key to an existing custom provider. */
  initial?: Partial<CustomProviderInput>
}) {
  const [value, setValue] = useState<CustomProviderInput>(EMPTY)
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<CustomProviderResult | null>(null)
  const { toast } = useSonner()
  const abortRef = useRef<AbortController | null>(null)
  const nameId = useId()
  const urlId = useId()
  const keyId = useId()
  const typeId = useId()

  // Reset form tiap kali dialog dibuka; batalkan request yang masih jalan saat ditutup.
  // Depend on the prefill fields, not the object, so a parent re-render with a
  // fresh object literal does not wipe what the user already typed.
  const initialName = initial?.name
  const initialBaseUrl = initial?.baseUrl
  const initialType = initial?.type
  useEffect(() => {
    if (open) {
      setValue({
        ...EMPTY,
        ...(initialName ? { name: initialName } : {}),
        ...(initialBaseUrl ? { baseUrl: initialBaseUrl } : {}),
        ...(initialType ? { type: initialType } : {}),
      })
      setTouched(false)
      setBusy(false)
      setResult(null)
      return
    }
    abortRef.current?.abort()
  }, [open, initialName, initialBaseUrl, initialType])

  const errors = validate(value)
  const hasErrors = Object.keys(errors).length > 0

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setTouched(true)
    if (hasErrors) return

    setBusy(true)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      const res = await api.addProvider(
        {
          name: value.name.trim(),
          base_url: value.baseUrl.trim(),
          api_key: value.apiKey.trim(),
          type: value.type,
        },
        ctrl.signal,
      )
      setResult(res)
      onAdded?.(res)
    } catch (err) {
      if (ctrl.signal.aborted) return
      toast.error(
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
      title={result ? 'Provider Added' : initial?.name ? 'Add API key' : 'Add Custom Provider'}
      description={
        result
          ? result.restart_required
            ? 'API key verified. The provider is active after the server restarts.'
            : 'API key verified. The provider is active now.'
          : 'Connect an OpenAI- or Anthropic-compatible endpoint.'
      }
      size="md"
      footer={
        result ? (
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
              form="add-provider-form"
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
            </Button>
          </>
        )
      }
    >
      {result ? (
        <ProviderResult result={result} />
      ) : (
        <form id="add-provider-form" onSubmit={submit} noValidate className="space-y-3">
        <div>
          <Label htmlFor={nameId}>Provider name</Label>
          <Input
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
          />
          {touched && errors.name && (
            <p id={`${nameId}-err`} className="mt-1 text-[12px] text-danger" role="alert">
              {errors.name}
            </p>
          )}
        </div>

        <div>
          <Label htmlFor={urlId}>Base URL</Label>
          <Input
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
          />
          {touched && errors.baseUrl && (
            <p id={`${urlId}-err`} className="mt-1 text-[12px] text-danger" role="alert">
              {errors.baseUrl}
            </p>
          )}
        </div>

        <div>
          <Label htmlFor={keyId}>API key</Label>
          <Input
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
          <div className="grid grid-cols-1 gap-2 min-[480px]:grid-cols-2">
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
        {result.restart_required
          ? 'Restart the server to activate this provider, then use models as '
          : 'Use models as '}
        <span className="font-mono text-ink">{result.name}/&lt;model&gt;</span>.
      </p>
    </div>
  )
}
