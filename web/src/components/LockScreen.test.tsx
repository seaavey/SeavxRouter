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
  it('setup pertama: field password + konfirmasi, toggle tampilkan bekerja', async () => {
    renderLock({ password_supported: true, password_set: false, setup_allowed: true })
    const password = await screen.findByLabelText('Admin password baru')
    expect(screen.getByLabelText('Ulangi password')).toBeTruthy()
    expect(password.getAttribute('type')).toBe('password')
    fireEvent.click(screen.getByRole('button', { name: 'Tampilkan' }))
    expect(password.getAttribute('type')).toBe('text')
    expect(screen.getByLabelText('Ulangi password').getAttribute('type')).toBe('text')
    expect(screen.getByRole('button', { name: 'Buat password' })).toBeTruthy()
  })

  it('setup lewat tunnel ditolak: tanpa field, diarahkan ke master key', async () => {
    renderLock({ password_supported: true, password_set: false, setup_allowed: false })
    expect(await screen.findByText(/hanya bisa dari mesin server/)).toBeTruthy()
    expect(screen.queryByLabelText('Admin password baru')).toBeNull()
    expect(screen.getByRole('button', { name: /Pakai master API key/ })).toBeTruthy()
  })

  it('password sudah ada: form login dan mode master key bisa dibuka', async () => {
    renderLock({ password_supported: true, password_set: true, setup_allowed: false })
    expect(await screen.findByLabelText('Admin password')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Pakai master API key/ }))
    expect(screen.getByLabelText('Master API key')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Kembali ke login password/ }))
    expect(screen.getByLabelText('Admin password')).toBeTruthy()
  })
})
