import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { createAppRouter } from '@/Router'
import { AuthProvider } from '@/contexts/AuthProvider'
import { ThemeProvider } from '@/contexts/ThemeProvider'
import { SonnerProvider } from '@/contexts/SonnerProvider'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  // The page persists its request setup; tests must start from defaults.
  localStorage.clear()
  window.history.pushState({}, '', '/admin/')
})

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 300, status, text: async () => JSON.stringify(body) } as Response
}

/** Response whose body is an SSE stream of raw `data:` chunks. */
function sseResponse(chunks: string[]) {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
  return { ok: true, status: 200, body, text: async () => '' } as unknown as Response
}

const status = {
  object: 'admin_status',
  version: 'v1.2.3',
  commit: 'a1b2c3d4e5',
  uptime_seconds: 3600,
  listen_addr: '127.0.0.1:20128',
  usage_db: true,
  keys_db: true,
  auth_enabled: true,
  providers: 2,
  accounts: 2,
  models: 2,
  combos: 1,
}

async function renderPlayground(
  chatResponse: () => Response = () =>
    jsonResponse({
      model: 'a/one',
      choices: [{ message: { content: 'Halo dari model.' } }],
      usage: { prompt_tokens: 4, completion_tokens: 5, total_tokens: 9 },
    }),
) {
  const calls: Array<{ url: string; method: string; body?: string }> = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    const method = (init as RequestInit | undefined)?.method ?? 'GET'
    calls.push({ url, method, body: init?.body ? String(init.body) : undefined })
    if (url.startsWith('/v1/admin/status')) return jsonResponse(status)
    if (url.startsWith('/v1/quota')) return jsonResponse({ data: [] })
    if (url.startsWith('/v1/admin/combos')) {
      return jsonResponse({ data: [{ name: 'coding', models: ['a/one', 'b/two'] }] })
    }
    if (url.startsWith('/v1/models')) {
      return jsonResponse({
        data: [
          { id: 'a/one', object: 'model', created: 0, owned_by: 'alpha' },
          { id: 'b/two', object: 'model', created: 0, owned_by: 'beta' },
        ],
      })
    }
    if (url.startsWith('/v1/chat/completions')) return chatResponse()
    return jsonResponse({}, 404)
  })
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  window.history.pushState({}, '', '/admin/playground')
  const router = createAppRouter()
  await router.load()
  render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <SonnerProvider>
            <RouterProvider router={router} />
          </SonnerProvider>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  )
  return { calls, queryClient }
}

/** Streaming defaults to on; turn it off for the non-streaming cases. */
async function disableStreaming() {
  const toggle = await screen.findByRole('switch', { name: 'Streaming' })
  if (toggle.getAttribute('aria-checked') === 'true') fireEvent.click(toggle)
}

describe('PlaygroundPage', () => {
  it('sends the prompt and renders the answer with usage', async () => {
    const { calls, queryClient } = await renderPlayground()

    const prompt = await screen.findByLabelText('Pesan user', {}, { timeout: 5000 })
    await disableStreaming()
    const send = screen.getByText('Kirim').closest('button') as HTMLButtonElement
    expect(send.disabled).toBe(true)

    fireEvent.change(prompt, { target: { value: 'Tes satu' } })
    expect(send.disabled).toBe(false)
    fireEvent.click(send)

    expect(await screen.findByText('Halo dari model.')).toBeTruthy()
    // Answer metadata: total plus the in/out breakdown.
    expect(screen.getByText('9')).toBeTruthy()
    expect(screen.getByText(/in 4/)).toBeTruthy()
    expect(screen.getByText(/out 5/)).toBeTruthy()

    const chat = calls.find((c) => c.url === '/v1/chat/completions')
    expect(chat?.method).toBe('POST')
    expect(chat?.body).toContain('Tes satu')
    expect(chat?.body).toContain('"stream":false')
    queryClient.clear()
  }, 30_000)

  it('sends with Enter from the prompt textarea', async () => {
    const { calls, queryClient } = await renderPlayground()

    const prompt = await screen.findByLabelText('Pesan user', {}, { timeout: 5000 })
    await disableStreaming()
    fireEvent.change(prompt, { target: { value: 'Lewat shortcut' } })
    fireEvent.keyDown(prompt, { key: 'Enter' })

    expect(await screen.findByText('Halo dari model.')).toBeTruthy()
    expect(
      calls.some(
        (c) => c.url === '/v1/chat/completions' && c.body?.includes('Lewat shortcut'),
      ),
    ).toBe(true)
    queryClient.clear()
  }, 30_000)

  it('streams content and reasoning with the token breakdown', async () => {
    const { queryClient } = await renderPlayground(() =>
      sseResponse([
        'data: {"model":"a/one","choices":[{"delta":{"reasoning_content":"Mikir dulu."}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"Halo "}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"dari stream."}}]}\n\n',
        'data: {"choices":[{"delta":{}}],"usage":{"prompt_tokens":4,"completion_tokens":5,"total_tokens":9,"prompt_tokens_details":{"cached_tokens":2},"completion_tokens_details":{"reasoning_tokens":1}}}\n\n',
        'data: [DONE]\n\n',
      ]),
    )

    const prompt = await screen.findByLabelText('Pesan user', {}, { timeout: 5000 })
    fireEvent.change(prompt, { target: { value: 'Tes stream' } })
    fireEvent.keyDown(prompt, { key: 'Enter' })

    expect(await screen.findByText(/Halo/, {}, { timeout: 5000 })).toBeTruthy()
    expect(await screen.findByText(/dari stream\./)).toBeTruthy()
    // Reasoning arrives as its own collapsible block.
    expect(screen.getByText('Reasoning')).toBeTruthy()
    // TTFT is only meaningful for streaming (the switch hint also says TTFT).
    expect(screen.getByText('TTFT', { exact: true })).toBeTruthy()
    // Input excludes the cached part, which is shown separately.
    expect(screen.getByText(/in 2 \(\+2 cache\)/)).toBeTruthy()
    expect(screen.getByText(/reasoning 1/)).toBeTruthy()
    queryClient.clear()
  }, 30_000)

  it('keeps the partial answer when the stream fails midway', async () => {
    const { queryClient } = await renderPlayground(() =>
      sseResponse([
        'data: {"choices":[{"delta":{"content":"Sebagian jawaban"}}]}\n\n',
        'data: {"error":{"message":"Semua provider gagal.","status":502}}\n\n',
      ]),
    )

    const prompt = await screen.findByLabelText('Pesan user', {}, { timeout: 5000 })
    fireEvent.change(prompt, { target: { value: 'Tes gagal' } })
    fireEvent.keyDown(prompt, { key: 'Enter' })

    // Both the error and what already streamed stay on screen.
    expect(await screen.findByText('Request gagal')).toBeTruthy()
    expect(screen.getByText('Semua provider gagal.')).toBeTruthy()
    expect(screen.getByText(/Sebagian jawaban/)).toBeTruthy()
    queryClient.clear()
  }, 30_000)
})
