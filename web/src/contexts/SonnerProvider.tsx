// Sonner context: toast notifications for the admin panel. This provider
// owns the single <Toaster> — placement, duration, and styling against
// the design tokens — and follows the app theme via useTheme, so toasts
// switch together with the light/dark toggle. Must render inside
// <ThemeProvider>. Call sites use `useSonner()` and the `toast` function
// it returns (toast.success, toast.error, toast.dismiss, ...).
import { createContext, useMemo } from 'react'
import type { ReactNode } from 'react'
import { Toaster, toast } from 'sonner'
import useTheme from '@/hooks/useTheme'

export interface SonnerContextValue {
  toast: typeof toast
}

export const SonnerContext = createContext<SonnerContextValue | null>(null)

export function SonnerProvider({ children }: { children: ReactNode }) {
  const { theme } = useTheme()

  const value = useMemo<SonnerContextValue>(() => ({ toast }), [])

  return (
    <SonnerContext.Provider value={value}>
      {children}
      <Toaster
        theme={theme}
        position="bottom-right"
        closeButton
        duration={4000}
        toastOptions={{
          style: {
            background: 'var(--color-surface)',
            color: 'var(--color-ink)',
            border: '1px solid var(--color-border)',
          },
        }}
      />
    </SonnerContext.Provider>
  )
}
