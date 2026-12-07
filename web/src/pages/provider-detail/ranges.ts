// Logika rentang waktu dan titik grafik untuk halaman detail provider.
// Semua fungsi di sini murni supaya bisa dipakai ulang dan diuji terpisah.
import type { UsageGroup } from "../../lib/api";
import type { ChartPoint } from "../../components/LineChart";
import type { ProviderHealth } from "../../lib/providers";
import type { UsageRange } from "../../lib/queries";

/** Rentang yang dipilih pengguna; 'auto' = mengikuti pemakaian terakhir provider. */
export type RangeChoice = UsageRange | "all" | "auto";

export const RANGES: { value: RangeChoice; label: string; days: number }[] = [
  { value: "24h", label: "24 jam", days: 1 },
  { value: "7d", label: "7 hari", days: 7 },
  { value: "30d", label: "30 hari", days: 30 },
  // "Semua" tanpa batas awal: menjawab "provider ini pernah dipakai kapan?"
  // walau pemakaian terakhirnya lebih tua dari 30 hari.
  { value: "all", label: "Semua", days: 30 },
];

export const AUTO_RANGE: UsageRange = "7d";

/** Jumlah hari untuk tiap rentang, dipakai menggambar titik grafik. */
export const AUTO_DAYS: Record<UsageRange, number> = {
  "24h": 1,
  "7d": 7,
  "30d": 30,
};

export const RECENT_LIMIT = 15;

/** Filter visibilitas tabel Models. */
export type VisibilityFilter = "all" | "visible" | "hidden";

export const DOT_TONE: Record<ProviderHealth, string> = {
  operational: "bg-success",
  limited: "bg-warning",
  no_accounts: "bg-faint",
  error: "bg-danger",
  unknown: "bg-faint",
};

export interface OverviewMetric {
  label: string;
  value: number | undefined;
  format: (n: number) => string;
  hint: string;
  /** 'pending' menyembunyikan angka dan menampilkan placeholder statis. */
  state: "ready" | "pending" | "unavailable";
}

function localDayKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function shortDate(d: Date): string {
  return d.toLocaleDateString("id-ID", { day: "numeric", month: "short" });
}

function longDate(d: Date): string {
  return d.toLocaleDateString("id-ID", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** Umur sebuah kunci hari "YYYY-MM-DD" terhadap hari ini, dalam hari. */
export function daysAgo(dayKey: string): number {
  const then = new Date(`${dayKey}T00:00:00`).getTime();
  if (Number.isNaN(then)) return Number.POSITIVE_INFINITY;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((today.getTime() - then) / 86_400_000);
}

/**
 * Pilih rentang yang paling berguna tanpa menyesatkan. Prioritas: pemakaian
 * dalam 7 hari terakhir -> 7 hari; selain itu -> 30 hari. Pemakaian yang lebih
 * tua dari 30 hari tetap terlihat lewat catatan "terakhir dipakai ..." dan
 * tab "Semua", jadi UI tidak pernah diam-diam menampilkan nol.
 */
export function autoRangeFor(days: UsageGroup[]): UsageRange {
  const used = days.filter((d) => d.requests > 0);
  if (used.length === 0) return AUTO_RANGE;
  return daysAgo(used[used.length - 1].key) <= 7 ? "7d" : "30d";
}

/** "3 Des 2026" dari kunci hari, untuk catatan pemakaian terakhir. */
export function fmtDayKey(dayKey: string): string {
  const d = new Date(`${dayKey}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dayKey;
  return d.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/**
 * Satu titik per hari dalam rentang. Hari tanpa baris di /v1/usage diberi
 * null (bukan 0) supaya garis terputus, bukan turun ke nol — jeda hari tanpa
 * request tidak boleh terbaca seperti penurunan.
 */
export function dailyPoints(
  rows: UsageGroup[],
  days: number,
  pick: (r: UsageGroup) => number,
): ChartPoint[] {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const now = new Date();
  const out: ChartPoint[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const key = localDayKey(d);
    const row = byKey.get(key);
    out.push({
      key,
      value: row ? pick(row) : null,
      label: shortDate(d),
      detail: longDate(d),
    });
  }
  return out;
}
