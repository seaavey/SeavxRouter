// Penyimpanan lokal berversi (vercel-react-best-practices:
// client-localstorage-schema). Kunci membawa versi, semua akses
// dibungkus try/catch karena get/set bisa melempar di mode privat,
// saat kuota habis, atau saat penyimpanan dimatikan. Kunci lama tanpa
// versi dimigrasi satu kali, lalu dihapus.
const VERSION = 'v1'

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function safeSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Penyimpanan tidak tersedia — panggil tetap aman, nilai tidak tersimpan.
  }
}

function safeRemove(key: string): void {
  try {
    localStorage.removeItem(key)
  } catch {
    // Abaikan.
  }
}

export function versionedGet(baseKey: string): string | null {
  const current = safeGet(`${baseKey}:${VERSION}`)
  if (current !== null) return current
  // Migrasi satu kali dari kunci lama tanpa versi.
  const legacy = safeGet(baseKey)
  if (legacy !== null) {
    safeSet(`${baseKey}:${VERSION}`, legacy)
    safeRemove(baseKey)
    return legacy
  }
  return null
}

export function versionedSet(baseKey: string, value: string | null): void {
  if (value === null) safeRemove(`${baseKey}:${VERSION}`)
  else safeSet(`${baseKey}:${VERSION}`, value)
}
