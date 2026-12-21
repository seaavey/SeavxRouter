import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from '@/contexts/ThemeProvider'
import { SonnerProvider } from '@/contexts/SonnerProvider'
import ProviderLoginDialog from './ProviderLoginDialog'
import { jsonResponse } from '@/test-utils'

const START = {
  provider: 'workbuddy',
  attempt_id: 'attempt-1',
  auth_url: 'https://example.test/login?state=secret',
  expires_at: '2026-12-15T13:35:00Z',
  status: 'pending',
  restart_required: false,
}

function renderDialog() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <SonnerProvider>
          <ProviderLoginDialog provider="workbuddy" onClose={vi.fn()} />
        </SonnerProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  )
  return { queryClient, invalidate }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('ProviderLoginDialog', () => {
  it('starts, opens the auth URL, waits pending, then completes and refreshes providers', async () => {
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null)
    let statusCalls = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (method === 'POST' && url === '/v1/admin/providers/workbuddy/login') {
        return jsonResponse(START, 201)
      }
      if (method === 'GET' && url === '/v1/admin/providers/workbuddy/login/attempt-1') {
        statusCalls++
        if (statusCalls === 1) {
          return jsonResponse({ ...START, auth_url: undefined, status: 'pending' })
        }
        return jsonResponse({
          provider: 'workbuddy',
          attempt_id: 'attempt-1',
          status: 'complete',
          account: 'op@example.com',
          restart_required: false,
        })
      }
      throw new Error(`unexpected fetch ${method} ${url}`)
    })

    const { invalidate } = renderDialog()

    // Pending: waiting state plus a manual link to the auth URL.
    expect(await screen.findByText(/Waiting for sign-in to finish/)).toBeTruthy()
    expect(openSpy).toHaveBeenCalledWith(
      START.auth_url,
      '_blank',
      'noopener,noreferrer',
    )
    const link = screen.getByRole('link', { name: /Open sign-in page/ })
    expect(link.getAttribute('href')).toBe(START.auth_url)
    expect(screen.getByText(/doesn't cancel sign-in/)).toBeTruthy()

    // Complete on the next status poll (2s interval): account label and
    // the live-activation statement from the server.
    expect(
      await screen.findByText(/op@example\.com/, undefined, { timeout: 4000 }),
    ).toBeTruthy()
    expect(screen.getByText(/active right away, with no restart/)).toBeTruthy()
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['admin-providers'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['quota'] })
    // The new account's models must load without a manual reload.
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['models'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['admin-models'] })
  })

  it('states restart required when the server says so', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if ((init?.method ?? 'GET') === 'POST') {
        return jsonResponse({ ...START, restart_required: true }, 201)
      }
      return jsonResponse({
        provider: 'workbuddy',
        attempt_id: 'attempt-1',
        status: 'complete',
        account: 'op@example.com',
        restart_required: true,
      })
    })
    renderDialog()
    expect(await screen.findByText(/becomes active after the server restarts/)).toBeTruthy()
    expect(screen.queryByText(/active right away/)).toBeNull()
  })

  it('shows expired and offers a retry that starts a new attempt', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    let starts = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const method = init?.method ?? 'GET'
      if (method === 'POST') {
        starts++
        return jsonResponse({ ...START, attempt_id: `attempt-${starts}` }, 201)
      }
      return jsonResponse({
        provider: 'workbuddy',
        attempt_id: 'attempt-1',
        status: starts === 1 ? 'expired' : 'pending',
        restart_required: false,
      })
    })
    renderDialog()
    expect(await screen.findByText(/expired before it finished/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText(/Waiting for sign-in to finish/)).toBeTruthy()
    expect(starts).toBe(2)
  })

  it('shows failed with the sanitized server reason', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if ((init?.method ?? 'GET') === 'POST') return jsonResponse(START, 201)
      return jsonResponse({
        provider: 'workbuddy',
        attempt_id: 'attempt-1',
        status: 'failed',
        reason: 'the provider sign-in could not be completed',
        restart_required: false,
      })
    })
    renderDialog()
    expect(await screen.findByText('Sign-in failed.')).toBeTruthy()
    expect(
      screen.getByText('the provider sign-in could not be completed'),
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  })

  it('cancel stops the attempt server-side and shows cancelled', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (_input, init) => {
        const method = init?.method ?? 'GET'
        if (method === 'POST') return jsonResponse(START, 201)
        if (method === 'DELETE') {
          return jsonResponse({
            provider: 'workbuddy',
            attempt_id: 'attempt-1',
            status: 'cancelled',
            restart_required: false,
          })
        }
        return jsonResponse({
          provider: 'workbuddy',
          attempt_id: 'attempt-1',
          status: 'pending',
          restart_required: false,
        })
      })
    renderDialog()
    expect(await screen.findByText(/Waiting for sign-in to finish/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel sign-in' }))
    expect(await screen.findByText(/Sign-in canceled/)).toBeTruthy()
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/v1/admin/providers/workbuddy/login/attempt-1',
        expect.objectContaining({ method: 'DELETE' }),
      )
    })
  })

  it('shows failed when the start request is refused', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      jsonResponse(
        {
          error: {
            message: 'login for provider "workbuddy" is not supported yet',
            code: 'login_not_supported',
          },
        },
        501,
      ),
    )
    renderDialog()
    expect(await screen.findByText('Sign-in failed.')).toBeTruthy()
    expect(screen.getByText(/not supported yet/)).toBeTruthy()
  })

  it('takes the pasted code for manual-paste sign-in and completes after it is accepted', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    let submitted: unknown = null
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (method === 'POST' && url === '/v1/admin/providers/workbuddy/login') {
        return jsonResponse({ ...START, code_submit: true }, 201)
      }
      if (method === 'POST' && url === '/v1/admin/providers/workbuddy/login/attempt-1/code') {
        submitted = JSON.parse(String(init?.body))
        return jsonResponse(
          { object: 'admin_provider_login', provider: 'workbuddy', attempt_id: 'attempt-1', status: 'pending' },
          202,
        )
      }
      if (method === 'GET') {
        if (submitted === null) {
          return jsonResponse({ provider: 'workbuddy', attempt_id: 'attempt-1', status: 'pending', restart_required: false })
        }
        return jsonResponse({
          provider: 'workbuddy',
          attempt_id: 'attempt-1',
          status: 'complete',
          account: 'op@example.com',
          restart_required: false,
        })
      }
      throw new Error(`unexpected fetch ${method} ${url}`)
    })
    renderDialog()

    const input = (await screen.findByLabelText(/Paste the code from the sign-in page/)) as HTMLInputElement
    const submit = screen.getByRole('button', { name: 'Submit code' }) as HTMLButtonElement
    expect(submit.disabled).toBe(true)

    fireEvent.change(input, { target: { value: '  abc123#state-1  ' } })
    expect(submit.disabled).toBe(false)
    fireEvent.click(submit)

    await waitFor(() => {
      expect(submitted).toEqual({ code: 'abc123#state-1' })
    })
    expect(
      await screen.findByText(/op@example\.com/, undefined, { timeout: 4000 }),
    ).toBeTruthy()
  })

  it('keeps the code form and shows the refusal when the server rejects the code', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (method === 'POST' && url === '/v1/admin/providers/workbuddy/login') {
        return jsonResponse({ ...START, code_submit: true }, 201)
      }
      if (method === 'POST' && url.endsWith('/code')) {
        return jsonResponse(
          {
            error: {
              message: 'the code was not accepted; paste the full code#state from the sign-in page',
              code: 'login_code_rejected',
            },
          },
          400,
        )
      }
      return jsonResponse({ provider: 'workbuddy', attempt_id: 'attempt-1', status: 'pending', restart_required: false })
    })
    renderDialog()

    const input = (await screen.findByLabelText(/Paste the code from the sign-in page/)) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'wrong' } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit code' }))

    expect(await screen.findByText(/was not accepted/)).toBeTruthy()
    expect(screen.getByLabelText(/Paste the code from the sign-in page/)).toBeTruthy()
    expect(screen.queryByText('Sign-in failed.')).toBeNull()
  })
})
