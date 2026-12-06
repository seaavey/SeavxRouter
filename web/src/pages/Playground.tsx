import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, getApiKey } from '../lib/api'
import { modelsQueryOptions } from '../lib/queries'
import { Card, btnGhost, btnPrimary, inputCls } from '../components/ui'

interface ChatMsg {
  role: 'system' | 'user' | 'assistant'
  content: string
}

interface ChoiceDelta {
  choices?: { delta?: { content?: string; reasoning_content?: string }; message?: { content?: string } }[]
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
}

export function PlaygroundPage() {
  const modelsQ = useQuery(modelsQueryOptions())
  const models = modelsQ.data?.data ?? []

  const [model, setModel] = useState('')
  const [system, setSystem] = useState('')
  const [input, setInput] = useState('')
  const [temperature, setTemperature] = useState(0.7)
  const [maxTokens, setMaxTokens] = useState('')
  const [stream, setStream] = useState(true)
  const [history, setHistory] = useState<ChatMsg[]>([])
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lastUsage, setLastUsage] = useState<ChoiceDelta['usage'] | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const effectiveModel = model || models[0]?.id || ''

  async function send() {
    if (!effectiveModel || !input.trim() || pending) return
    setError(null)
    setLastUsage(null)
    const userMsg: ChatMsg = { role: 'user', content: input.trim() }
    const messages: ChatMsg[] = [
      ...(system.trim() ? [{ role: 'system' as const, content: system.trim() }] : []),
      ...history,
      userMsg,
    ]
    setHistory((h) => [...h, userMsg])
    setInput('')
    setPending(true)

    const body: Record<string, unknown> = {
      model: effectiveModel,
      messages,
      temperature,
      stream,
    }
    if (maxTokens) body.max_tokens = Number(maxTokens)

    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    const key = getApiKey()
    if (key) headers['Authorization'] = `Bearer ${key}`

    try {
      if (stream) {
        const res = await fetch('/v1/chat/completions', {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: (abortRef.current = new AbortController()).signal,
        })
        if (!res.ok) {
          const t = await res.text()
          throw new Error(`HTTP ${res.status}: ${t.slice(0, 300)}`)
        }
        if (!res.body) throw new Error('Respons tidak memiliki body stream.')
        // Tambah placeholder asisten, isi bertahap dari SSE.
        setHistory((h) => [...h, { role: 'assistant', content: '' }])
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buf = ''
        let acc = ''
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          buf += decoder.decode(value, { stream: true })
          let idx: number
          while ((idx = buf.indexOf('\n\n')) >= 0) {
            const raw = buf.slice(0, idx)
            buf = buf.slice(idx + 2)
            for (const line of raw.split('\n')) {
              if (!line.startsWith('data:')) continue
              const data = line.slice(5).trim()
              if (data === '[DONE]') continue
              try {
                const chunk = JSON.parse(data) as ChoiceDelta
                const delta =
                  chunk.choices?.[0]?.delta?.content ?? chunk.choices?.[0]?.message?.content ?? ''
                if (delta) {
                  acc += delta
                  const snapshot = acc
                  setHistory((h) => {
                    const next = [...h]
                    next[next.length - 1] = { role: 'assistant', content: snapshot }
                    return next
                  })
                }
                if (chunk.usage) setLastUsage(chunk.usage)
              } catch {
                // Baris SSE non-JSON diabaikan.
              }
            }
          }
        }
      } else {
        const data = await api.chat({ ...body, stream: false })
        const content =
          (data.choices as { message?: { content?: string } }[] | undefined)?.[0]?.message
            ?.content ?? JSON.stringify(data, null, 2)
        const usage = data.usage as ChoiceDelta['usage'] | undefined
        if (usage) setLastUsage(usage)
        setHistory((h) => [...h, { role: 'assistant', content }])
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') {
        setError('Permintaan dibatalkan.')
      } else {
        setError((e as Error).message ?? 'Gagal mengirim chat.')
      }
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Playground</h1>
        <p className="text-sm text-muted">Coba model lewat /v1/chat/completions — streaming bila tersedia.</p>
      </div>

      <div className="grid gap-6 xl:grid-cols-[340px_1fr]">
        <Card title="Pengaturan">
          <div className="space-y-4">
            <label className="block text-sm font-medium">
              Model
              <select
                value={effectiveModel}
                onChange={(e) => setModel(e.target.value)}
                className={`${inputCls} mt-1 font-mono`}
                disabled={modelsQ.isPending}
              >
                {modelsQ.isPending && <option>Memuat model…</option>}
                {modelsQ.isError && <option value="">Gagal memuat model</option>}
                {models.map((m) => (
                  <option key={m.id} value={m.id}>{m.id}</option>
                ))}
              </select>
            </label>
            <label className="block text-sm font-medium">
              System prompt
              <textarea
                value={system}
                onChange={(e) => setSystem(e.target.value)}
                rows={3}
                placeholder="Kamu adalah asisten yang membantu…"
                className={`${inputCls} mt-1 resize-y`}
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-sm font-medium">
                Temperature
                <input
                  type="number"
                  min={0}
                  max={2}
                  step={0.1}
                  value={temperature}
                  onChange={(e) => setTemperature(Number(e.target.value))}
                  className={`${inputCls} mt-1`}
                />
              </label>
              <label className="block text-sm font-medium">
                Max tokens
                <input
                  type="number"
                  min={1}
                  value={maxTokens}
                  onChange={(e) => setMaxTokens(e.target.value)}
                  placeholder="Tidak dibatasi"
                  className={`${inputCls} mt-1`}
                />
              </label>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={stream}
                onChange={(e) => setStream(e.target.checked)}
                className="h-4 w-4 accent-accent"
              />
              Streaming (SSE)
            </label>
            <button
              onClick={() => {
                setHistory([])
                setError(null)
                setLastUsage(null)
              }}
              className={btnGhost}
            >
              Bersihkan percakapan
            </button>
            {modelsQ.isError && (
              <p className="text-sm text-danger">
                Model gagal dimuat: {(modelsQ.error as Error).message}. Periksa apakah server berjalan.
              </p>
            )}
          </div>
        </Card>

        <Card
          title="Percakapan"
          subtitle={effectiveModel ? `Model: ${effectiveModel}` : 'Pilih model dulu'}
          actions={
            lastUsage ? (
              <span className="font-mono text-xs text-muted">
                {lastUsage.prompt_tokens ?? '—'} prompt, {lastUsage.completion_tokens ?? '—'} selesai,{' '}
                {lastUsage.total_tokens ?? '—'} total
              </span>
            ) : undefined
          }
        >
          <div className="space-y-3">
            {history.length === 0 && (
              <p className="rounded-xl bg-surface px-4 py-8 text-center text-sm text-muted">
                Belum ada pesan. Tulis pesan di bawah dan kirim.
              </p>
            )}
            {history.map((m, i) => (
              <div
                key={i}
                className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm whitespace-pre-wrap ${
                  m.role === 'user'
                    ? 'ml-auto bg-accent-soft text-ink'
                    : m.role === 'system'
                      ? 'bg-surface text-muted italic'
                      : 'bg-surface text-ink'
                }`}
              >
                <p className="mb-1 text-xs font-medium text-muted">
                  {m.role === 'user' ? 'Kamu' : m.role === 'system' ? 'System' : 'Asisten'}
                </p>
                {m.content || (pending && i === history.length - 1 ? '…' : '')}
              </div>
            ))}
            {error && (
              <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>
            )}
            <div className="flex gap-2 pt-2">
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    send()
                  }
                }}
                rows={2}
                placeholder="Tulis pesan… (Enter untuk kirim, Shift+Enter baris baru)"
                className={`${inputCls} resize-y`}
                disabled={pending}
              />
              <div className="flex flex-col gap-2">
                <button onClick={send} disabled={pending || !input.trim() || !effectiveModel} className={btnPrimary}>
                  {pending ? 'Mengirim…' : 'Kirim'}
                </button>
                {pending && (
                  <button
                    onClick={() => abortRef.current?.abort()}
                    className={btnGhost}
                  >
                    Batal
                  </button>
                )}
              </div>
            </div>
          </div>
        </Card>
      </div>
    </div>
  )
}
