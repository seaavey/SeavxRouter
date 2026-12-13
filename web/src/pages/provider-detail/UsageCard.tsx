import { Card, fmtCompact, fmtNum, fmtPercent, fmtDuration } from "@/components/ui";
import { LineChart, type ChartPoint } from "@/components/LineChart";
import type { UsageGroup } from "@/lib/apiTypes";
import type { UsageRange } from "@/lib/queries";
import { RANGES, fmtDayKey, type RangeChoice } from "@/lib/providerRanges";
import cn from "@/lib/cn";
import { SmallMetric } from "./Overview";

export interface RequestStatsSummary {
  successRate: number | undefined;
  errorCount: number;
  clientErrors: number;
  serverErrors: number;
  avgLatency: number | undefined;
  p95Latency: number | undefined;
  logTotal: number;
}

/**
 * Kartu "Usage & analytics": tab rentang, dua grafik harian, dan kesehatan
 * request dari ledger log. Semua data diturunkan halaman induk supaya angka di
 * strip metrik dan di sini tidak pernah berbeda.
 */
export function UsageCard({
  providerName,
  rangeChoice,
  displayedRange,
  onRangeChange,
  rangeLabel,
  lastUsageDay,
  outsideRange,
  activeRow,
  usageError,
  requestPoints,
  tokenPoints,
  hasDailyData,
  granularity,
  dailyLoading,
  dailyError,
  onRetryDaily,
  waiting,
  requestStats,
  logStatsUnavailable,
  emptyLogHint,
}: {
  providerName: string;
  rangeChoice: RangeChoice;
  /** Rentang efektif yang sedang ditampilkan (termasuk pilihan 'auto'). */
  displayedRange: UsageRange | "all" | undefined;
  onRangeChange: (value: RangeChoice) => void;
  rangeLabel: string;
  lastUsageDay: string | undefined;
  outsideRange: boolean;
  activeRow: UsageGroup | undefined;
  usageError: unknown;
  requestPoints: ChartPoint[];
  tokenPoints: ChartPoint[];
  hasDailyData: boolean;
  /** Bucket of the plotted series: per hour for a 24-hour range, per day otherwise. */
  granularity: "hour" | "day";
  dailyLoading: boolean;
  dailyError: unknown;
  onRetryDaily: () => void;
  /** Placeholder data dari rentang sebelumnya sedang tampil. */
  waiting: boolean;
  requestStats: RequestStatsSummary;
  logStatsUnavailable: boolean;
  emptyLogHint: string;
}) {
  const {
    successRate,
    errorCount,
    clientErrors,
    serverErrors,
    avgLatency,
    p95Latency,
    logTotal,
  } = requestStats;

  return (
    <Card
      title="Usage & analytics"
      subtitle={
        usageError
          ? "Data pemakaian tidak tersedia dari server."
          : rangeChoice === "all"
            ? "Seluruh riwayat pemakaian yang tercatat di server"
            : `Pemakaian tercatat · ${rangeLabel} terakhir${
                outsideRange
                  ? ` · terakhir dipakai ${fmtDayKey(lastUsageDay as string)}`
                  : ""
              }`
      }
      actions={
        <div
          className="flex items-center gap-0.5"
          role="group"
          aria-label="Rentang waktu pemakaian"
        >
          {RANGES.map((r) => {
            // Tab yang sedang tampil (termasuk pilihan otomatis) tidak punya
            // aksi: mengkliknya tidak boleh diam-diam mengubah mode.
            const isActive = rangeChoice === r.value;
            const isAuto = rangeChoice === "auto" && displayedRange === r.value;
            const current = isActive || isAuto;
            return (
              <button
                key={r.value}
                onClick={() => {
                  if (current) return;
                  onRangeChange(r.value);
                }}
                aria-pressed={current}
                title={
                  isAuto
                    ? "Rentang otomatis: dipilih dari pemakaian terakhir provider ini"
                    : isActive
                      ? `Klik untuk kembali ke rentang otomatis`
                      : undefined
                }
                className={cn(
                  "h-7 rounded-md px-2 text-[12px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                  current ? "bg-surface-2 text-ink" : "text-muted hover:text-ink",
                )}
              >
                {r.label}
                {isAuto && <span className="sr-only"> (otomatis)</span>}
              </button>
            );
          })}
        </div>
      }
    >
      {usageError !== undefined && usageError !== null && (
        <p className="mb-3 rounded-md bg-danger-soft px-2.5 py-1.5 text-[12px] text-danger">
          Gagal memuat pemakaian:{" "}
          {(usageError as Error)?.message ?? "kesalahan tidak diketahui"}
        </p>
      )}

      {/* Saat ganti rentang, grafik tetap tampil (angka lama) dengan opasitas
          turun sampai data baru tiba — bukan berkedip kosong lalu terisi. */}
      <div
        className={cn(
          "grid gap-5 transition-opacity duration-150 lg:grid-cols-2",
          waiting ? "opacity-50" : "opacity-100",
        )}
        aria-busy={waiting}
      >
        <figure className="min-w-0">
          <figcaption className="mb-2 flex items-baseline justify-between gap-2">
            <span className="text-[12px] font-medium text-ink">Request</span>
            <span className="text-[11px] text-faint tabular-nums">
              {activeRow ? `${fmtNum(activeRow.requests)} total` : "—"}
            </span>
          </figcaption>
          {dailyLoading ? (
            <ChartPlaceholder />
          ) : dailyError ? (
            <ChartError error={dailyError} onRetry={onRetryDaily} />
          ) : (
            <LineChart
              points={requestPoints}
              ariaLabel={`Permintaan harian provider ${providerName}`}
              format={(n) => fmtCompact(Math.round(n))}
              unit=" permintaan"
              emptyLabel="Tidak ada pemakaian tercatat pada rentang ini."
            />
          )}
        </figure>

        <figure className="min-w-0">
          <figcaption className="mb-2 flex items-baseline justify-between gap-2">
            <span className="text-[12px] font-medium text-ink">Token</span>
            <span className="text-[11px] text-faint tabular-nums">
              {activeRow ? `${fmtCompact(activeRow.total_tokens)} total` : "—"}
            </span>
          </figcaption>
          {dailyLoading ? (
            <ChartPlaceholder />
          ) : dailyError ? (
            <ChartError error={dailyError} onRetry={onRetryDaily} />
          ) : (
            <LineChart
              points={tokenPoints}
              ariaLabel={`Token harian provider ${providerName}`}
              format={(n) => fmtCompact(Math.round(n))}
              unit=" token"
              emptyLabel="Tidak ada pemakaian token pada rentang ini."
            />
          )}
        </figure>
      </div>

      {!dailyLoading && !waiting && !dailyError && hasDailyData && (
        <p className="mt-2 text-[11px] text-faint">
          {granularity === "hour"
            ? "Satu titik per jam, dihitung dari tabel usage. Jam tanpa pemakaian dibiarkan kosong, bukan nol."
            : "Satu titik per hari, dihitung dari tabel usage. Hari tanpa pemakaian dibiarkan kosong, bukan nol."}
        </p>
      )}

      {/* Kesehatan request dari semua log tercatat. */}
      <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-border pt-3.5 sm:grid-cols-4">
        <SmallMetric
          label="Success rate"
          value={successRate !== undefined ? fmtPercent(successRate) : "—"}
          hint={
            logStatsUnavailable
              ? "Tidak tersedia"
              : logTotal > 0
                ? `${fmtNum(logTotal - errorCount)}/${fmtNum(logTotal)} log tercatat`
                : emptyLogHint
          }
          tone={
            successRate === undefined
              ? undefined
              : successRate >= 95
                ? "success"
                : successRate >= 80
                  ? "warning"
                  : "danger"
          }
        />
        <SmallMetric
          label="Errors"
          value={logTotal > 0 ? fmtNum(errorCount) : "—"}
          hint={
            logStatsUnavailable
              ? "Tidak tersedia"
              : logTotal > 0
                ? `${fmtNum(clientErrors)} 4xx · ${fmtNum(serverErrors)} 5xx`
                : emptyLogHint
          }
          tone={
            serverErrors > 0 ? "danger" : clientErrors > 0 ? "warning" : undefined
          }
        />
        <SmallMetric
          label="Latency rata-rata"
          value={avgLatency !== undefined ? fmtDuration(avgLatency) : "—"}
          hint={
            logStatsUnavailable
              ? "Tidak tersedia"
              : logTotal > 0
                ? "Dari semua log tercatat"
                : emptyLogHint
          }
        />
        <SmallMetric
          label="Latency p95"
          value={p95Latency !== undefined ? fmtDuration(p95Latency) : "—"}
          hint={
            logStatsUnavailable
              ? "Tidak tersedia"
              : logTotal > 0
                ? "Dari semua log tercatat"
                : emptyLogHint
          }
        />
      </div>
    </Card>
  );
}

function ChartPlaceholder() {
  // 228px = LineChart default height (200) + bottom padding (28), so the
  // placeholder occupies exactly the space the real chart will.
  return (
    <div
      className="flex h-[228px] items-end gap-1.5"
      role="status"
      aria-label="Memuat grafik"
    >
      {Array.from({ length: 14 }).map((_, i) => (
        <span
          key={i}
          aria-hidden="true"
          className="block flex-1 animate-pulse rounded bg-surface-2"
          style={{ height: `${30 + ((i * 37) % 60)}%` }}
        />
      ))}
    </div>
  );
}

function ChartError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="flex h-[228px] flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border px-3 text-center">
      <p className="text-[12px] text-muted">
        Grafik harian tidak dapat dimuat:{" "}
        <span className="text-ink">
          {(error as Error)?.message ?? "kesalahan tidak diketahui"}
        </span>
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="text-[12px] font-medium text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        Coba lagi
      </button>
    </div>
  );
}
