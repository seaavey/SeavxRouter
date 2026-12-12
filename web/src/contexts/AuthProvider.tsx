// Auth context for the admin-only panel.
//
// Credential model: the panel logs in with the admin password
// (POST /v1/admin/login), and the server answers with a short-lived session
// token stored through lib/credentials. Every API request sends it as
// `Authorization: Bearer <token>`. The legacy master API key still works and
// stays as a fallback credential, so a deployment that never set a password
// keeps operating unchanged.
//
// Note: `isAuthenticated` only means a credential is stored. Whether
// the server accepts it is still decided by the probe query in
// Router.tsx, which drives the LockScreen on 401/403.
import { createContext, useCallback, useMemo } from 'react'
import type { ReactNode } from 'react'
import useApiKey from '@/hooks/useApiKey'
import useSessionToken from '@/hooks/useSessionToken'

export interface AuthContextValue {
  /** Session token from a password login, or null. */
  sessionToken: string | null
  /** Legacy master API key, or null. */
  apiKey: string | null
  /** True when a credential is stored (not yet server-validated). */
  isAuthenticated: boolean
  /**
   * True when the session holds admin access. The panel has a single
   * credential, so this currently mirrors `isAuthenticated`; split it
   * from `isAuthenticated` here when the backend grows real roles.
   */
  isAdmin: boolean
  /** Store the token a password login/setup returned (empty logs out). */
  login: (token: string) => void
  /** Store a master API key (legacy path). */
  loginWithApiKey: (key: string) => void
  /** Forget the stored credentials locally. Callers clear the query cache. */
  logout: () => void
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [apiKey, setStoredApiKey] = useApiKey()
  const [sessionToken, setStoredSessionToken] = useSessionToken()

  const login = useCallback(
    (token: string) => setStoredSessionToken(token.trim() || null),
    [setStoredSessionToken],
  )
  const loginWithApiKey = useCallback(
    (key: string) => setStoredApiKey(key.trim() || null),
    [setStoredApiKey],
  )
  const logout = useCallback(() => {
    // Drop both locally. Revoking the server-side session happens in the
    // caller that still holds the token (Settings card calls adminLogout).
    setStoredSessionToken(null)
    setStoredApiKey(null)
  }, [setStoredSessionToken, setStoredApiKey])

  const isAuthenticated =
    (sessionToken !== null && sessionToken !== '') || (apiKey !== null && apiKey !== '')

  const value = useMemo<AuthContextValue>(
    () => ({
      sessionToken,
      apiKey,
      isAuthenticated,
      isAdmin: isAuthenticated,
      login,
      loginWithApiKey,
      logout,
    }),
    [sessionToken, apiKey, isAuthenticated, login, loginWithApiKey, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
