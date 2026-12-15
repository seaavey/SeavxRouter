// SeavxRouter API client — all requests are relative (same-origin).
// Dev: Vite proxies /v1 -> 127.0.0.1:20128. Production: the SPA is served
// from disk by the same binary (-webui-dir), so /v1 stays same-origin and
// needs no CORS.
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
    throw new ApiError(0, 'Could not connect to the server (127.0.0.1:20128). Make sure seavxrouter is running.')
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
      err.error?.message ?? err.message ?? `Request failed (HTTP ${res.status})`
    throw new ApiError(res.status, message, err.error?.code)
  }
  return data as T
}

/** Request options for `streamSSE`: method, body (already a string), extra headers. */
export interface SSERequestInit {
  method?: 'GET' | 'POST'
  body?: string
  headers?: Record<string, string>
}

/** SSE via fetch (not EventSource) so the Authorization header can be sent. */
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
    throw new ApiError(res.status, `Stream failed (HTTP ${res.status})`)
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
        // ': keepalive' lines are ignored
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
