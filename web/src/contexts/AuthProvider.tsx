// Auth context for the admin-only panel.
//
// Credential model today: the single admin password IS the master API
// key. `login(password)` stores it through the same versioned-storage
// store `lib/api` already uses, and every API request keeps sending it
// as `Authorization: Bearer <key>`.
//
// There is no password-login endpoint on the backend yet. When one
// lands (e.g. POST /v1/admin/login returning a token), replace only the
// body of `login` below with that request and store the returned token
// via `setStoredApiKey` — `useAuth`/`useAdmin` consumers stay unchanged.
//
// Note: `isAuthenticated` only means a credential is stored. Whether
// the server accepts it is still decided by the probe query in
// Router.tsx, which drives the LockScreen on 401/403.
import { createContext, useCallback, useMemo } from 'react'
import type { ReactNode } from 'react'
import useApiKey from '@/hooks/useApiKey'

export interface AuthContextValue {
  /** Stored credential, or null when logged out. */
  apiKey: string | null
  /** True when a credential is stored (not yet server-validated). */
  isAuthenticated: boolean
  /**
   * True when the session holds admin access. The panel has a single
   * credential, so this currently mirrors `isAuthenticated`; split it
   * from `isAuthenticated` here when the backend grows real roles.
   */
  isAdmin: boolean
  /** Log in with the admin password (stored trimmed; empty logs out). */
  login: (password: string) => void
  /** Forget the stored credential. Callers clear the query cache. */
  logout: () => void
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [apiKey, setStoredApiKey] = useApiKey()

  const login = useCallback(
    (password: string) => setStoredApiKey(password.trim() || null),
    [setStoredApiKey],
  )
  const logout = useCallback(() => setStoredApiKey(null), [setStoredApiKey])

  const isAuthenticated = apiKey !== null && apiKey !== ''

  const value = useMemo<AuthContextValue>(
    () => ({
      apiKey,
      isAuthenticated,
      isAdmin: isAuthenticated,
      login,
      logout,
    }),
    [apiKey, isAuthenticated, login, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
