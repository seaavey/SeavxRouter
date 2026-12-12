// useAdmin — the admin session without exposing the raw credential.
// Use for admin-only UI (gating controls on `isAdmin`) and for the
// login/logout actions; use `useAuth` only where the key itself is
// genuinely needed.
import useAuth from './useAuth'
import type { AuthContextValue } from '@/contexts/AuthProvider'

type AdminAuth = Omit<AuthContextValue, 'apiKey' | 'sessionToken'>

export default function useAdmin(): AdminAuth {
  const { isAdmin, isAuthenticated, login, loginWithApiKey, logout } = useAuth()
  return { isAdmin, isAuthenticated, login, loginWithApiKey, logout }
}
