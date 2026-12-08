// Theme context: light/dark mode for the admin panel. The choice is
// persisted in versioned storage (seavx-theme:v1) and applied as the
// `dark` class on <html> (see the Tailwind dark variant in index.css).
// Main.tsx applies the stored class before first paint to avoid a theme
// flash; this provider then owns the state for the rest of the session.
import { createContext, useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { versionedGet, versionedSet } from '@/lib/storage'

export const THEME_STORAGE = 'seavx-theme'

export type Theme = 'light' | 'dark'

export interface ThemeContextValue {
  theme: Theme
  isDark: boolean
  setTheme: (theme: Theme) => void
  toggleTheme: () => void
}

export const ThemeContext = createContext<ThemeContextValue | null>(null)

function initialTheme(): Theme {
  return versionedGet(THEME_STORAGE) === 'dark' ? 'dark' : 'light'
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(initialTheme)

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
    versionedSet(THEME_STORAGE, theme)
  }, [theme])

  const setTheme = useCallback((next: Theme) => setThemeState(next), [])
  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'))
  }, [])

  const value = useMemo<ThemeContextValue>(
    () => ({ theme, isDark: theme === 'dark', setTheme, toggleTheme }),
    [theme, setTheme, toggleTheme],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}
