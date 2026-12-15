import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Dev: proxy /v1 ke server Go (tanpa CORS). Produksi: SPA disajikan dari
// folder on-disk (via -webui-dir), bukan di-embed di binary Go. API tetap
// relatif (same-origin) di bawah basepath /admin/.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Cross-folder imports use the "@/..." alias (mirrored in tsconfig
  // paths) instead of ../../ chains; same-folder imports stay relative.
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  // Served at /admin/ in every environment, jadi asset URLs harus absolut
  // di bawah prefix itu. A Relative base ('./') resolves assets against
  // current route, yang break deep route pada direct load / refresh:
  // /admin/providers/<name> akan request /admin/providers/assets/... dan
  // dapat SPA fallback HTML.
  base: '/admin/',
  build: {
    // Output keluar dari paket Go. Copy/symlink hasilnya ke ~/.seavx/webui
    // (atau mana saja), lalu jalankan server dengan -webui-dir <dir>.
    outDir: fileURLToPath(new URL('../internal/webui/web/dist', import.meta.url)),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // Pisahkan vendor dari kode aplikasi supaya vendor di-cache panjang
        // dan tidak ikut dibangun ulang setiap perubahan halaman.
        manualChunks: (id) => {
          if (id.includes('node_modules')) {
            if (/@tanstack/.test(id)) return 'tanstack-vendor'
            if (/lucide-react/.test(id)) return 'lucide-vendor'
            if (/sonner|clsx|tailwind-merge/.test(id)) return 'ui-vendor'
            return 'vendor'
          }
        },
      },
    },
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

