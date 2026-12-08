import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { router } from './Router'
import { AuthProvider } from './contexts/AuthProvider'
import { SonnerProvider } from './contexts/SonnerProvider'
import { THEME_STORAGE, ThemeProvider } from './contexts/ThemeProvider'
import { versionedGet } from './lib/storage'
import './index.css'

// Initial theme from versioned storage (default: light), applied before
// first paint so there is no flash; ThemeProvider owns it from here on.
if (versionedGet(THEME_STORAGE) === 'dark') {
  document.documentElement.classList.add('dark')
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <SonnerProvider>
            <RouterProvider router={router} />
          </SonnerProvider>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>,
)
