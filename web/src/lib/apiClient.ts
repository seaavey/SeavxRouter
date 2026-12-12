// API client SeavxRouter — semua request relatif (same-origin).
// Dev: Vite mem-proxy /v1 -> 127.0.0.1:20128. Produksi: SPA disajikan dari
// disk oleh binary yang sama (-webui-dir), jadi /v1 tetap satu origin dan
// tidak butuh CORS.
import { getCredential } from './credentials'

export class ApiError extends Error {
  status: number
  code?: string
  constructor(status: number, message: string, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const credential = getCredential()
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (init.headers) {
    for (const [k, v] of new Headers(init.headers).entries()) headers[k] = v
  }
  if (credential) headers['Authorization'] = `Bearer ${credential}`
  let res: Response
  try {
    res = await fetch(path, { ...init, headers })
  } catch {
    throw new ApiError(0, 'Tidak dapat terhubung ke server (127.0.0.1:20128). Pastikan seavxrouter berjalan.')
  }
  const text = await res.text()
  let data: unknown = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }
  if (!res.ok) {
    const err = (data ?? {}) as { error?: { message?: string; code?: string }; message?: string }
    const message =
      err.error?.message ?? err.message ?? `Permintaan gagal (HTTP ${res.status})`
    throw new ApiError(res.status, message, err.error?.code)
  }
  return data as T
}

/** Opsi request untuk `streamSSE`: method, body (sudah string), header tambahan. */
export interface SSERequestInit {
  method?: 'GET' | 'POST'
  body?: string
  headers?: Record<string, string>
}

/** SSE via fetch (bukan EventSource) agar header Authorization bisa dikirim. */
export async function streamSSE(
  path: string,
  onEvent: (event: string, data: string) => void,
  signal: AbortSignal,
  init: SSERequestInit = {},
): Promise<void> {
  const credential = getCredential()
  const headers: Record<string, string> = { Accept: 'text/event-stream' }
  if (init.body !== undefined) headers['Content-Type'] = 'application/json'
  if (init.headers) Object.assign(headers, init.headers)
  if (credential) headers['Authorization'] = `Bearer ${credential}`
  const res = await fetch(path, { method: init.method ?? 'GET', headers, body: init.body, signal })
  if (!res.ok || !res.body) {
    throw new ApiError(res.status, `Stream gagal (HTTP ${res.status})`)
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let event = 'message'
  const flush = (chunk: string) => {
    buf += chunk
    let idx: number
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const raw = buf.slice(0, idx)
      buf = buf.slice(idx + 2)
      let data = ''
      event = 'message'
      for (const line of raw.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('data:')) data += line.slice(5).trim()
        // ': keepalive' diabaikan
      }
      if (data) onEvent(event, data)
    }
  }
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    flush(decoder.decode(value, { stream: true }))
  }
  flush(decoder.decode())
}
