import { useCallback, useSyncExternalStore } from 'react'
import { getApiKey, setApiKey, subscribeApiKey } from '@/lib/apiClient'

/** Stored master key, reactive across the panel (see lib/apiClient). */
export default function useApiKey(): [string | null, (k: string | null) => void] {
  const key = useSyncExternalStore(subscribeApiKey, getApiKey)
  return [key, useCallback((k: string | null) => setApiKey(k), [])]
}
