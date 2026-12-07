import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Dev: proxy /v1 ke server Go (tanpa CORS). Produksi: SPA di-embed di binary
// yang sama dan disajikan di /admin/, jadi API tetap relatif (same-origin).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Cross-folder imports use the "@/..." alias (mirrored in tsconfig
  // paths) instead of ../../ chains; same-folder imports stay relative.
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  // Served at /admin/ in every environment (embedded in the Go binary),
  // so asset URLs must be absolute under that prefix. A relative base
  // ('./') resolves assets against the current route, which breaks deep
  // routes on direct load or refresh: /admin/providers/<name> would
  // request /admin/providers/assets/... and get the SPA fallback HTML.
  base: '/admin/',
  build: {
    // Output langsung ke folder yang di-embed binary Go (internal/webui),
    // supaya `bun run build` saja sudah cukup — tidak perlu salin manual.
    outDir: '../internal/webui/web/dist',
    emptyOutDir: true,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/v1': 'http://127.0.0.1:20128',
      '/healthz': 'http://127.0.0.1:20128',
    },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
  },
})
