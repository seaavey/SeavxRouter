import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient } from '@tanstack/react-query'
import { AuthContext } from '@/contexts/AuthProvider'
import { jsonResponse, testProviders } from '@/test-utils'
import LockScreen from './LockScreen'

function renderLock(info: object) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => jsonResponse(info)),
  )
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    testProviders(
      <AuthContext.Provider
        value={{
          sessionToken: null,
          apiKey: null,
          isAuthenticated: false,
          login: vi.fn(),
          loginWithApiKey: vi.fn(),
          logout: vi.fn(),
          isAdmin: false,
        }}
      >
        <LockScreen onUnlock={vi.fn()} />
      </AuthContext.Provider>,
      qc,
    ),
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('LockScreen', () => {
  it('first setup: password + confirm fields, show toggle works', async () => {
    renderLock({ password_supported: true, password_set: false, setup_allowed: true })
    const password = await screen.findByLabelText('New admin password')
    expect(screen.getByLabelText('Repeat password')).toBeTruthy()
    expect(password.getAttribute('type')).toBe('password')
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    expect(password.getAttribute('type')).toBe('text')
    expect(screen.getByLabelText('Repeat password').getAttribute('type')).toBe('text')
    expect(screen.getByRole('button', { name: 'Create password' })).toBeTruthy()
  })

  it('setup via tunnel is refused: no fields, pointed to the master key', async () => {
    renderLock({ password_supported: true, password_set: false, setup_allowed: false })
    expect(await screen.findByText(/only available from the server machine/)).toBeTruthy()
    expect(screen.queryByLabelText('New admin password')).toBeNull()
    expect(screen.getByRole('button', { name: /Use master API key/ })).toBeTruthy()
  })

  it('password already set: sign-in form and master key mode both open', async () => {
    renderLock({ password_supported: true, password_set: true, setup_allowed: false })
    expect(await screen.findByLabelText('Admin password')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Use master API key/ }))
    expect(screen.getByLabelText('Master API key')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Back to password sign-in/ }))
    expect(screen.getByLabelText('Admin password')).toBeTruthy()
  })
})
