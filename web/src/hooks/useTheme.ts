// useTheme — read the theme context. Throws outside <ThemeProvider> so
// a missing provider fails loudly instead of silently rendering light.
import { useContext } from 'react'
import { ThemeContext } from '@/contexts/ThemeProvider'
import type { ThemeContextValue } from '@/contexts/ThemeProvider'

export default function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext)
  if (value === null) {
    throw new Error('useTheme must be used within a ThemeProvider')
  }
  return value
}
