// Logika rentang waktu dan titik grafik untuk halaman detail provider.
// Semua fungsi di sini murni supaya bisa dipakai ulang dan diuji terpisah.
import type { UsageGroup } from "@/lib/apiTypes";
import type { ChartPoint } from "@/components/LineChart";
import type { ProviderHealth } from "@/lib/providers";
import type { UsageRange } from "@/lib/queries";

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

function localHourKey(d: Date): string {
  return `${localDayKey(d)}T${String(d.getHours()).padStart(2, "0")}`;
}

/**
 * Server timestamps are stored and grouped in UTC ("YYYY-MM-DDTHH" for hours,
 * "YYYY-MM-DD" for days). Chart buckets are local calendar units, so every
 * server key is converted before matching; otherwise WIB (UTC+7) shifts each
 * bucket by seven hours and late-evening usage lands on the wrong day.
 */
export function utcHourToLocalKey(key: string): string {
  const d = new Date(`${key}:00:00Z`);
  return Number.isNaN(d.getTime()) ? key : localHourKey(d);
}

export function utcDayToLocalKey(key: string): string {
  const d = new Date(`${key}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? key : localDayKey(d);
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
 * request tidak boleh terbaca seperti penurunan. Baris server ber-key UTC,
 * jadi tiap key dikonversi ke hari lokal dulu sebelum dicocokkan.
 *
 * `breakdown` opsional: rincian per titik (mis. Input/Output/Cache) untuk
 * tooltip grafik.
 */
export function dailyPoints(
  rows: UsageGroup[],
  days: number,
  pick: (r: UsageGroup) => number,
  breakdown?: (r: UsageGroup) => { label: string; value: string }[],
): ChartPoint[] {
  const byKey = mergeByLocalKey(rows, utcDayToLocalKey);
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
      breakdown: row && breakdown ? breakdown(row) : undefined,
    });
  }
  return out;
}

function shortHour(d: Date): string {
  return `${String(d.getHours()).padStart(2, "0")}:00`;
}

/**
 * Merge server rows that land in the same local bucket (UTC keys can collide
 * once converted across a timezone offset) into one row per local key. Every
 * numeric field is summed so a tooltip breakdown built from the merged row
 * (input/output/cache) matches the bucket total.
 */
const USAGE_FIELDS = [
  "requests",
  "prompt_tokens",
  "completion_tokens",
  "thinking_tokens",
  "cached_tokens",
  "total_tokens",
  "cost_usd",
] as const;

function mergeByLocalKey(
  rows: UsageGroup[],
  toLocalKey: (key: string) => string,
): Map<string, UsageGroup> {
  const byKey = new Map<string, UsageGroup>();
  for (const r of rows) {
    const key = toLocalKey(r.key);
    const prev = byKey.get(key);
    if (!prev) byKey.set(key, r);
    else {
      const merged: UsageGroup = { ...prev };
      for (const field of USAGE_FIELDS) merged[field] = prev[field] + r[field];
      byKey.set(key, merged);
    }
  }
  return byKey;
}

/**
 * Satu titik per jam untuk `hours` jam terakhir. Server mengelompokkan per jam
 * UTC, jadi key dikonversi ke jam lokal dulu. Jam tanpa pemakaian menjadi
 * null, sama seperti dailyPoints, supaya garis terputus dan bukan nol.
 *
 * `breakdown` opsional: rincian per titik (mis. Input/Output/Cache) untuk
 * tooltip grafik.
 */
export function hourlyPoints(
  rows: UsageGroup[],
  hours: number,
  pick: (r: UsageGroup) => number,
  breakdown?: (r: UsageGroup) => { label: string; value: string }[],
): ChartPoint[] {
  const byKey = mergeByLocalKey(rows, utcHourToLocalKey);
  const now = new Date();
  const out: ChartPoint[] = [];
  // Iterasi per jam lewat Date (bukan ms tetap) supaya aman terhadap DST.
  for (let i = hours - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setHours(now.getHours() - i, 0, 0, 0);
    const key = localHourKey(d);
    const row = byKey.get(key);
    out.push({
      key,
      value: row ? pick(row) : null,
      label: shortHour(d),
      detail: `${longDate(d)} · ${shortHour(d)}`,
      breakdown: row && breakdown ? breakdown(row) : undefined,
    });
  }
  return out;
}
