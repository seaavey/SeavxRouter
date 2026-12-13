import type { ReactElement, ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from '@/contexts/ThemeProvider'
import { SonnerProvider } from '@/contexts/SonnerProvider'

// testProviders wraps a component under test in the app-wide providers every
// page needs (react-query, theme, toasts). Create one client per test so
// cached queries never leak between cases.
export function testProviders(ui: ReactNode, queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })): ReactElement {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <SonnerProvider>{ui}</SonnerProvider>
      </ThemeProvider>
    </QueryClientProvider>
  )
}

// jsonResponse fakes a fetch Response carrying a JSON body.
export function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 300, status, text: async () => JSON.stringify(body) } as Response
}
