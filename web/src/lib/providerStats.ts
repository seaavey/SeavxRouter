// Statistik request per provider dari jendela log terakhir.
//
// Halaman detail provider dulu hanya memakai log yang kebetulan ada di jendela
// 100 baris teratas, sehingga provider yang jarang dipakai selalu tampil "—"
// walau ada riwayat. Di sini statistik dihitung dari seluruh jendela log
// terbaru (default 1000 baris = batas retensi server) memakai endpoint
// ringkasan — tanpa body request/response — supaya ringan.

import { api } from './apiEndpoints'
import { type LogEntry } from './apiTypes'

/** Batas retensi log di server (`logRetention` di internal/httpapi/logging.go). */
export const LOG_WINDOW = 1000

export interface ProviderLogStats {
  /** Jumlah log provider ini di dalam jendela. */
  total: number
  successful: number
  clientErrors: number
  serverErrors: number
  /** 0-100, undefined bila belum ada log. */
  successRate: number | undefined
  avgLatency: number | undefined
  p95Latency: number | undefined
  /** Log provider ini, terbaru lebih dulu. */
  recent: LogEntry[]
}

/**
 * Hitung statistik untuk satu provider. `logs` boleh berisi log provider lain;
 * yang dihitung hanya yang cocok dengan `name` (nama provider di sistem).
 */
export function summarizeProviderLogs(logs: LogEntry[], name: string): ProviderLogStats {
  const mine = logs.filter((l) => l.provider === name)
  const total = mine.length
  if (total === 0) {
    return {
      total: 0,
      successful: 0,
      clientErrors: 0,
      serverErrors: 0,
      successRate: undefined,
      avgLatency: undefined,
      p95Latency: undefined,
      recent: [],
    }
  }
  let successful = 0
  let clientErrors = 0
  let serverErrors = 0
  let latencySum = 0
  for (const l of mine) {
    if (l.status >= 200 && l.status < 300) successful++
    else if (l.status >= 500) serverErrors++
    else if (l.status >= 400) clientErrors++
    latencySum += l.duration_ms || 0
  }
  // p95 dengan interpolasi "nearest-rank" yang sama dengan halaman lama:
  // urutkan latensi, ambil elemen di indeks floor(n * 0,95).
  const sorted = mine.map((l) => l.duration_ms || 0).sort((a, b) => a - b)
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]
  return {
    total,
    successful,
    clientErrors,
    serverErrors,
    successRate: (successful / total) * 100,
    avgLatency: Math.round(latencySum / total),
    p95Latency: p95,
    recent: mine,
  }
}

/** Ambil jendela log ringkasan terbaru untuk statistik provider. */
export function fetchLogWindow(): Promise<LogEntry[]> {
  return api.logs(LOG_WINDOW, 0, false).then((r) => r.data ?? [])
}
