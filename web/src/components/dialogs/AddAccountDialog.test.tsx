import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ProviderRow } from '@/lib/providers'
import { jsonResponse, testProviders } from '@/test-utils'
import AddAccountDialog from './AddAccountDialog'

const cloudflare: ProviderRow = {
  name: 'cloudflare',
  type: 'builtin',
  authType: 'api_key',
  accounts: [],
  adminAccounts: [],
  accountCount: 0,
  limitedCount: 0,
  health: 'no_accounts',
  disabled: false,
  loginSupported: false,
  addAccountSupported: true,
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('AddAccountDialog', () => {
  it('requires the Cloudflare account ID, then posts the verified key', async () => {
    let body: unknown = null
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      body = JSON.parse(String(init?.body))
      return jsonResponse({
        provider: 'cloudflare',
        id: 'account:acc-1',
        label: 'acc-1',
        restart_required: false,
      })
    })
    render(
      testProviders(
        <AddAccountDialog provider={cloudflare} onClose={vi.fn()} />,
      ),
    )

    fireEvent.change(screen.getByLabelText('API key'), {
      target: { value: 'cf-key' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Verify & add' }))
    expect(await screen.findByText(/Account ID is required/)).toBeTruthy()
    expect(body).toBeNull()

    fireEvent.change(screen.getByLabelText('Cloudflare account ID'), {
      target: { value: 'acc-1' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Verify & add' }))

    expect(await screen.findByText(/is stored/)).toBeTruthy()
    expect(screen.getByText(/active now/)).toBeTruthy()
    await waitFor(() => {
      expect(body).toEqual({ api_key: 'cf-key', account_id: 'acc-1' })
    })
  })

  it('states a restart requirement from the server', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({
        provider: 'cloudflare',
        label: 'acc-1',
        restart_required: true,
      }),
    )
    render(
      testProviders(
        <AddAccountDialog provider={cloudflare} onClose={vi.fn()} />,
      ),
    )
    fireEvent.change(screen.getByLabelText('API key'), {
      target: { value: 'cf-key' },
    })
    fireEvent.change(screen.getByLabelText('Cloudflare account ID'), {
      target: { value: 'acc-1' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Verify & add' }))
    expect(await screen.findByText(/after the server restarts/)).toBeTruthy()
  })
})
