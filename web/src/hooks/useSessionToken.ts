import { useCallback, useSyncExternalStore } from 'react'
import { getSessionToken, setSessionToken, subscribeCredential } from '@/lib/credentials'

/** Admin session token from password login, reactive across the panel. */
export default function useSessionToken(): [string | null, (t: string | null) => void] {
  const token = useSyncExternalStore(subscribeCredential, getSessionToken)
  return [token, useCallback((t: string | null) => setSessionToken(t), [])]
}
