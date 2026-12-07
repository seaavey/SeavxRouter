/**
 * Geser satu anggota combo satu langkah ke atas (-1) atau ke bawah (+1).
 * Urutan anggota adalah prioritas fallback, jadi fungsi ini hanya menukar
 * posisi dan tidak pernah mengubah isi daftar. Di luar batas, daftar asli
 * dikembalikan apa adanya.
 */
export default function moveMember(models: string[], index: number, delta: -1 | 1): string[] {
  const target = index + delta
  if (index < 0 || index >= models.length || target < 0 || target >= models.length) {
    return models
  }
  const next = [...models]
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}
