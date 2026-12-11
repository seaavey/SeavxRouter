import { useMemo } from "react";
import type { UsageGroup } from "@/lib/apiTypes";
import { usageGranularity } from "@/lib/queries";
import { dailyPoints, hourlyPoints } from "@/lib/providerRanges";
import { LineChart, type ChartPoint } from "@/components/LineChart";
import {
  Card,
  EmptyState,
  ErrorBox,
  fmtCompact,
  fmtNum,
  fmtUsd,
} from "@/components/ui";
import cn from "@/lib/cn";
import ChartFiguresSkeleton from "@/components/skeletons/usage/ChartFiguresSkeleton";
import {
  ALL_RANGE_MAX_DAYS,
  allRangeSpan,
  finiteNumber,
  tokenParts,
} from "./usageMetrics";
import {
  USAGE_RANGE_LABELS,
  type UsageRangeFilter,
} from "./usageFilters";

type TrendMetric = "requests" | "tokens" | "cost";

// Token first: it is the richest series (the tooltip breaks it down into
// input/cache/output/thinking), so it gets the full-width hero chart.
const TREND_METRICS: { value: TrendMetric; label: string }[] = [
  { value: "tokens", label: "Token" },
  { value: "requests", label: "Request" },
  { value: "cost", label: "Biaya" },
];

const DAYS: Record<Exclude<UsageRangeFilter, "all">, number> = {
  "24h": 1,
  "7d": 7,
  "30d": 30,
};

function rangeLabel(range: UsageRangeFilter): string {
  return range === "all"
    ? "Seluruh riwayat"
    : `${USAGE_RANGE_LABELS[range]} terakhir`;
}

function metricValue(metric: TrendMetric, row: UsageGroup): number {
  switch (metric) {
    case "requests":
      return finiteNumber(row.requests);
    case "tokens":
      return tokenParts(row).total;
    case "cost":
      return finiteNumber(row.cost_usd);
  }
}

function formatCost(n: number): string {
  // Ticks and tooltips of a cheap range would all read "$0.00"; keep small
  // costs legible instead of rounding them away.
  return n > 0 && n < 0.01 ? `$${n.toFixed(4)}` : fmtUsd(n);
}

function metricBreakdown(
  metric: TrendMetric,
  row: UsageGroup,
): { label: string; value: string }[] {
  switch (metric) {
    case "requests":
      return [{ label: "Total request", value: fmtNum(row.requests) }];
    case "tokens": {
      const tokens = tokenParts(row);
      return [
        { label: "Input", value: fmtCompact(tokens.input) },
        { label: "Cache", value: fmtCompact(tokens.cache) },
        { label: "Output", value: fmtCompact(tokens.output) },
        { label: "Thinking", value: fmtCompact(tokens.thinking) },
      ];
    }
    case "cost":
      return [{ label: "Total biaya", value: formatCost(row.cost_usd) }];
  }
}

function metricFormat(metric: TrendMetric): (n: number) => string {
  if (metric === "cost") return formatCost;
  return (n) => fmtCompact(Math.round(n));
}

function metricUnit(metric: TrendMetric): string {
  if (metric === "requests") return " request";
  if (metric === "tokens") return " token";
  return "";
}

/** Total, average and peak of one zero-filled series, formatted by metric. */
function formatBucket(metric: TrendMetric, value: number): string {
  if (metric === "requests") return fmtNum(Math.round(value));
  if (metric === "tokens") return fmtCompact(value);
  return formatCost(value);
}

function TrendChart({
  metric,
  points,
  range,
  className,
}: {
  metric: TrendMetric;
  points: ChartPoint[];
  range: UsageRangeFilter;
  className?: string;
}) {
  const label =
    TREND_METRICS.find((m) => m.value === metric)?.label ?? metric;
  const total = points.reduce((sum, point) => sum + (point.value ?? 0), 0);
  const peak = points.reduce(
    (best, point) =>
      (point.value ?? 0) > (best.value ?? 0) ? point : best,
    points[0],
  );
  const average = points.length > 0 ? total / points.length : 0;

  return (
    <figure className={cn("min-w-0", className)}>
      <figcaption className="mb-2 flex items-baseline justify-between gap-2">
        <span className="text-[12px] font-medium text-ink">{label}</span>
        <span className="text-[12px] tabular-nums text-muted">
          {formatBucket(metric, total)}
        </span>
      </figcaption>
      <LineChart
        points={points}
        ariaLabel={`Tren ${label.toLowerCase()} · ${rangeLabel(range)}`}
        format={metricFormat(metric)}
        unit={metricUnit(metric)}
        height={metric === "tokens" ? 180 : 150}
        area
        dots={points.length <= 32}
        emptyLabel="Tidak ada aktivitas pada rentang ini."
      />
      {points.length > 0 && (
        <p className="mt-1.5 text-[11px] text-faint">
          Rata-rata {formatBucket(metric, average)} · Puncak{" "}
          {formatBucket(metric, peak.value ?? 0)} ({peak.label ?? peak.key})
        </p>
      )}
    </figure>
  );
}

/**
 * Usage trend over the active range: hourly buckets for 24 hours, daily
 * buckets otherwise. All three metrics are plotted at once with the same
 * token math as the stats and the table; missing buckets are filled with 0
 * so the lines stay continuous through idle periods.
 */
export default function UsageTrendCard({
  range,
  rows,
  pending,
  waiting = false,
  error,
  onRetry,
}: {
  range: UsageRangeFilter;
  rows: UsageGroup[];
  pending: boolean;
  /** Placeholder data from the previous range is still on screen. */
  waiting?: boolean;
  error?: unknown;
  onRetry: () => void;
}) {
  const granularity = usageGranularity(range);
  const span = useMemo(
    () => (range === "all" ? allRangeSpan(rows) : undefined),
    [range, rows],
  );

  const series = useMemo(() => {
    const days =
      range === "24h" ? 1 : range === "all" ? (span?.days ?? 30) : DAYS[range];
    return TREND_METRICS.map(({ value: metric }) => {
      const pick = (row: UsageGroup) => metricValue(metric, row);
      const breakdown = (row: UsageGroup) => metricBreakdown(metric, row);
      const raw =
        granularity === "hour"
          ? hourlyPoints(rows, 24, pick, breakdown)
          : dailyPoints(rows, days, pick, breakdown);
      // Missing buckets are 0, not null: an idle hour is zero activity, and
      // the line must not break whenever nobody sent a request.
      return {
        metric,
        points: raw.map((point) => ({ ...point, value: point.value ?? 0 })),
      };
    });
  }, [rows, range, granularity, span]);

  return (
    <Card
      title="Tren pemakaian"
      subtitle={`${rangeLabel(range)} · per ${granularity === "hour" ? "jam" : "hari"}`}
    >
      {pending ? (
        <ChartFiguresSkeleton />
      ) : error !== undefined ? (
        <ErrorBox error={error} onRetry={onRetry} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Tidak ada pemakaian pada rentang ini"
          hint="Kirim request ke API atau pilih rentang waktu yang lebih panjang."
        />
      ) : (
        <div
          className={cn(
            "transition-opacity duration-150",
            waiting && "opacity-50",
          )}
          aria-busy={waiting}
        >
          <div className="grid gap-x-5 gap-y-5 lg:grid-cols-2">
            {series.map(({ metric, points }) => (
              <TrendChart
                key={metric}
                metric={metric}
                points={points}
                range={range}
                className={metric === "tokens" ? "lg:col-span-2" : undefined}
              />
            ))}
          </div>
          <p className="mt-3 text-[11px] text-faint">
            {span?.truncated
              ? `Menampilkan ${ALL_RANGE_MAX_DAYS} hari terakhir dari seluruh riwayat. `
              : ""}
            Satu titik per {granularity === "hour" ? "jam" : "hari"}, zona waktu
            lokal; bucket tanpa aktivitas dihitung 0.
          </p>
        </div>
      )}
    </Card>
  );
}
