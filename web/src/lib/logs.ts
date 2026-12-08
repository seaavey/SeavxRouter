import type { LogEntry } from "./apiTypes";

/**
 * Gabungkan dua daftar log menjadi satu tanpa duplikat berdasarkan `id`.
 * Urutan daftar pertama dipertahankan lebih dulu (mis. entri live di depan
 * snapshot), dan kemunculan pertama sebuah `id` yang menang. Dipakai semua
 * halaman yang menggabungkan snapshot server dengan live-tail SSE.
 */
export default function mergeLogEntries(
  first: LogEntry[],
  second: LogEntry[],
): LogEntry[] {
  const seen = new Set<string>();
  const merged: LogEntry[] = [];
  for (const entry of [...first, ...second]) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    merged.push(entry);
  }
  return merged;
}
