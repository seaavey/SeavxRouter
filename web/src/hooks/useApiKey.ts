import { useCallback, useSyncExternalStore } from 'react'
import { getApiKey, setApiKey, subscribeCredential } from '@/lib/credentials'

/** Stored master API key (legacy credential), reactive across the panel. */
export default function useApiKey(): [string | null, (k: string | null) => void] {
  const key = useSyncExternalStore(subscribeCredential, getApiKey)
  return [key, useCallback((k: string | null) => setApiKey(k), [])]
}
