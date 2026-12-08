// useSonner — read the sonner context. Throws outside <SonnerProvider>
// so a missing provider (and its single <Toaster>) fails loudly instead
// of silently dropping notifications.
//
// Usage: const { toast } = useSonner(); toast.success('Saved')
import { useContext } from 'react'
import { SonnerContext } from '@/contexts/SonnerProvider'
import type { SonnerContextValue } from '@/contexts/SonnerProvider'

export default function useSonner(): SonnerContextValue {
  const value = useContext(SonnerContext)
  if (value === null) {
    throw new Error('useSonner must be used within a SonnerProvider')
  }
  return value
}
