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
  window.history.pushState({}, '', '/admin/')
})

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 300, status, text: async () => JSON.stringify(body) } as Response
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

async function renderPlayground() {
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
    if (url.startsWith('/v1/chat/completions')) {
      return jsonResponse({
        model: 'a/one',
        choices: [{ message: { content: 'Halo dari model.' } }],
        usage: { prompt_tokens: 4, completion_tokens: 5, total_tokens: 9 },
      })
    }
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

describe('PlaygroundPage', () => {
  it('sends the prompt and renders the answer with usage', async () => {
    const { calls, queryClient } = await renderPlayground()

    const prompt = await screen.findByLabelText('Pesan user', {}, { timeout: 5000 })
    const send = screen.getByText('Kirim').closest('button') as HTMLButtonElement
    expect(send.disabled).toBe(true)

    fireEvent.change(prompt, { target: { value: 'Tes satu' } })
    expect(send.disabled).toBe(false)
    fireEvent.click(send)

    expect(await screen.findByText('Halo dari model.')).toBeTruthy()
    // Answer header: latency plus the token breakdown.
    expect(screen.getByText('9')).toBeTruthy()
    expect(screen.getByText(/in 4/)).toBeTruthy()
    expect(screen.getByText(/out 5/)).toBeTruthy()

    const chat = calls.find((c) => c.url === '/v1/chat/completions')
    expect(chat?.method).toBe('POST')
    expect(chat?.body).toContain('Tes satu')
    expect(chat?.body).toContain('"stream":false')
    queryClient.clear()
  }, 30_000)

  it('sends with Ctrl+Enter from the prompt textarea', async () => {
    const { calls, queryClient } = await renderPlayground()

    const prompt = await screen.findByLabelText('Pesan user', {}, { timeout: 5000 })
    fireEvent.change(prompt, { target: { value: 'Lewat shortcut' } })
    fireEvent.keyDown(prompt, { key: 'Enter', ctrlKey: true })

    expect(await screen.findByText('Halo dari model.')).toBeTruthy()
    expect(
      calls.some(
        (c) => c.url === '/v1/chat/completions' && c.body?.includes('Lewat shortcut'),
      ),
    ).toBe(true)
    queryClient.clear()
  }, 30_000)
})
