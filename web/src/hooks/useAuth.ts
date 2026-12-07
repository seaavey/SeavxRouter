// useAuth — read the auth context. Throws outside <AuthProvider> so a
// missing provider fails loudly instead of pretending to be logged out.
import { useContext } from 'react'
import { AuthContext } from '@/contexts/AuthProvider'
import type { AuthContextValue } from '@/contexts/AuthProvider'

export default function useAuth(): AuthContextValue {
  const value = useContext(AuthContext)
  if (value === null) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return value
}
