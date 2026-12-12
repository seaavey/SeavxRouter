import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { AuthProvider } from './AuthProvider'
import { getApiKey, getCredential, getSessionToken } from '@/lib/credentials'
import useAdmin from '@/hooks/useAdmin'
import useAuth from '@/hooks/useAuth'

function AuthProbe() {
  const { isAuthenticated, login, loginWithApiKey, logout } = useAuth()
  const admin = useAdmin()
  return (
    <div>
      <span data-testid="is-authenticated">{String(isAuthenticated)}</span>
      <span data-testid="is-admin">{String(admin.isAdmin)}</span>
      <span data-testid="admin-leaks-key">
        {'apiKey' in admin ? 'yes' : 'no'}
      </span>
      <button onClick={() => login('  session-token  ')}>login</button>
      <button onClick={() => login('   ')}>login-blank</button>
      <button onClick={() => loginWithApiKey('  master-key  ')}>login-key</button>
      <button onClick={logout}>logout</button>
    </div>
  )
}

describe('AuthProvider + useAuth/useAdmin', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('starts logged out and not admin', () => {
    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    )
    expect(screen.getByTestId('is-authenticated').textContent).toBe('false')
    expect(screen.getByTestId('is-admin').textContent).toBe('false')
    expect(screen.getByTestId('admin-leaks-key').textContent).toBe('no')
    expect(getCredential()).toBeNull()
  })

  it('login(token) stores the trimmed session token and grants admin', () => {
    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'login' }))
    expect(screen.getByTestId('is-authenticated').textContent).toBe('true')
    expect(screen.getByTestId('is-admin').textContent).toBe('true')
    expect(getSessionToken()).toBe('session-token')
    // The session token is sent first, the master key stays as fallback.
    expect(getCredential()).toBe('session-token')

    fireEvent.click(screen.getByRole('button', { name: 'logout' }))
    expect(screen.getByTestId('is-authenticated').textContent).toBe('false')
    expect(screen.getByTestId('is-admin').textContent).toBe('false')
    expect(getCredential()).toBeNull()
  })

  it('loginWithApiKey stores the legacy master key', () => {
    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'login-key' }))
    expect(screen.getByTestId('is-authenticated').textContent).toBe('true')
    expect(getApiKey()).toBe('master-key')
    expect(getCredential()).toBe('master-key')
  })

  it('login with a blank token logs out instead of storing empty', () => {
    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'login' }))
    fireEvent.click(screen.getByRole('button', { name: 'login-blank' }))
    expect(screen.getByTestId('is-authenticated').textContent).toBe('false')
    expect(getCredential()).toBeNull()
  })

  it('throws when useAuth is used outside AuthProvider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    function BareProbe() {
      useAuth()
      return null
    }
    expect(() => render(<BareProbe />)).toThrow(/AuthProvider/)
  })
})
