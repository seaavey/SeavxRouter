/**
 * Ikon provider:
 * 1. Provider bawaan memakai logo resmi yang disimpan di public/providers
 *    (diambil dari katalog ikon 9router).
 * 2. Provider custom / lain memakai favicon domain base_url-nya, tetapi
 *    diambil lewat backend kita (GET /v1/admin/favicon?url=...) — bukan
 *    langsung dari situs provider. Dengan begitu browser hanya menghubungi
 *    origin panel: tidak ada 404 lintas-origin atau error CORS di console,
 *    dan backend meng-cache hasilnya per domain.
 * Provider tanpa logo lokal dan tanpa favicon tidak menampilkan ikon sama
 * sekali (lihat ProviderAvatar), jadi tidak ada placeholder.
 */

// Nama alternatif -> nama file di public/providers.
const ALIASES: Record<string, string> = {
  cloudflare: 'cloudflare-ai',
  'cloudflare-ai-gateway': 'cloudflare-ai',
  'codebuddy-cn': 'codebuddy-intl',
  'codebuddy-int': 'codebuddy-intl',
  codebuddy: 'codebuddy-intl',
  // No WorkBuddy logo asset yet: reuse the CodeBuddy international
  // icon until one is added to public/providers.
  workbuddy: 'codebuddy-intl',
  'antigravity-ai': 'antigravity',
  'opencode-zen': 'opencode',
}

// Logo lokal yang tersedia di public/providers.
const LOCAL_LOGOS = new Set([
  'antigravity',
  'claude',
  'cloudflare-ai',
  'codebuddy-intl',
  'codex',
  'groq',
  'kiro',
  'nvidia',
  'opencode',
  'qoder',
])

/** True bila base URL bisa dipakai untuk mencari favicon. */
export function faviconUsable(baseUrl: string | undefined): boolean {
  if (!baseUrl) return false
  let url: URL
  try {
    url = new URL(baseUrl)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false
  const host = url.hostname.toLowerCase()
  return host !== '' && host !== 'localhost' && !/^\d+\.\d+\.\d+\.\d+$/.test(host)
}

/** URL endpoint ikon untuk sebuah base URL provider (di-proxy backend). */
export function faviconProxyUrl(baseUrl: string): string {
  return `/v1/admin/favicon?url=${encodeURIComponent(baseUrl)}`
}

/** URL ikon provider, atau string kosong bila tidak ada yang bisa dipakai. */
export function providerIcon(name: string, baseUrl?: string): string {
  const slug = ALIASES[name.toLowerCase()] ?? name.toLowerCase().trim()
  if (LOCAL_LOGOS.has(slug)) return `${import.meta.env.BASE_URL}providers/${slug}.png`
  if (baseUrl !== undefined && faviconUsable(baseUrl)) return faviconProxyUrl(baseUrl)
  return ''
}
