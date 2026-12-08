import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { AuthProvider } from './AuthProvider'
import { getApiKey } from '@/lib/apiClient'
import useAdmin from '@/hooks/useAdmin'
import useAuth from '@/hooks/useAuth'

function AuthProbe() {
  const { isAuthenticated, login, logout } = useAuth()
  const admin = useAdmin()
  return (
    <div>
      <span data-testid="is-authenticated">{String(isAuthenticated)}</span>
      <span data-testid="is-admin">{String(admin.isAdmin)}</span>
      <span data-testid="admin-leaks-key">
        {'apiKey' in admin ? 'yes' : 'no'}
      </span>
      <button onClick={() => login('  master-key  ')}>login</button>
      <button onClick={() => login('   ')}>login-blank</button>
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
    expect(getApiKey()).toBeNull()
  })

  it('login(password) stores the trimmed credential and grants admin', () => {
    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'login' }))
    expect(screen.getByTestId('is-authenticated').textContent).toBe('true')
    expect(screen.getByTestId('is-admin').textContent).toBe('true')
    expect(getApiKey()).toBe('master-key')

    fireEvent.click(screen.getByRole('button', { name: 'logout' }))
    expect(screen.getByTestId('is-authenticated').textContent).toBe('false')
    expect(screen.getByTestId('is-admin').textContent).toBe('false')
    expect(getApiKey()).toBeNull()
  })

  it('login with a blank password logs out instead of storing empty', () => {
    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'login' }))
    fireEvent.click(screen.getByRole('button', { name: 'login-blank' }))
    expect(screen.getByTestId('is-authenticated').textContent).toBe('false')
    expect(getApiKey()).toBeNull()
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
