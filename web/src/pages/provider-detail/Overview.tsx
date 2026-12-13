import type { ReactNode } from "react";
import ProviderAvatar from "@/components/ProviderAvatar";
import {
  AnimatedNumber,
  Badge,
  Skeleton,
  fmtDuration,
  fmtNum,
  fmtPercent,
} from "@/components/ui";
import {
  AUTH_LABEL,
  HEALTH_LABEL,
  formatProviderName,
  type ProviderRow,
} from "@/lib/providers";
import { DOT_TONE, type OverviewMetric } from "@/lib/providerRanges";
import cn from "@/lib/cn";

/** Header provider: identitas + metadata satu baris, tanpa badge. */
export function ProviderHeader({
  provider,
  successRate,
  successful,
  p95Latency,
  logTotal,
  logStatsUnavailable,
  emptyLogTitle,
}: {
  provider: ProviderRow;
  successRate: number | undefined;
  successful: number;
  p95Latency: number | undefined;
  logTotal: number;
  logStatsUnavailable: boolean;
  emptyLogTitle: string;
}) {
  const health = provider.health;
  return (
    <header className="flex flex-wrap items-start gap-x-4 gap-y-3">
      <ProviderAvatar
        name={provider.name}
        baseUrl={provider.baseUrl}
        size="lg"
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-[20px] leading-7 font-semibold tracking-tight text-ink">
            {formatProviderName(provider.name)}
          </h1>
          {provider.disabled && <Badge tone="neutral">Disabled</Badge>}
          <span className="font-mono text-[12px] text-faint">
            {provider.name}
          </span>
        </div>
        <dl className="mt-1.5 flex flex-wrap items-center gap-x-5 gap-y-1 text-[12px]">
          <div className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className={cn("h-1.5 w-1.5 rounded-full", DOT_TONE[health])}
            />
            <span className="text-ink">{HEALTH_LABEL[health]}</span>
          </div>
          <MetaItem label="Auth" value={AUTH_LABEL[provider.authType]} />
          <MetaItem
            label="Source"
            value={
              provider.type === "unknown"
                ? "—"
                : provider.type === "builtin"
                  ? "Builtin"
                  : "Custom"
            }
          />
          <MetaItem
            label="Success rate"
            value={successRate !== undefined ? fmtPercent(successRate) : "—"}
            title={
              logStatsUnavailable
                ? "Statistik tidak tersedia"
                : logTotal > 0
                  ? `${fmtNum(successful)}/${fmtNum(logTotal)} log tercatat`
                  : emptyLogTitle
            }
          />
          <MetaItem
            label="P95 latency"
            value={p95Latency !== undefined ? fmtDuration(p95Latency) : "—"}
            title={
              logStatsUnavailable
                ? "Statistik tidak tersedia"
                : logTotal > 0
                  ? "Dari semua log tercatat"
                  : emptyLogTitle
            }
          />
        </dl>
      </div>
    </header>
  );
}

export function MetaItem({
  label,
  value,
  title,
}: {
  label: string;
  value: string;
  title?: string;
}) {
  return (
    <div className="flex items-center gap-1.5" title={title}>
      <dt className="text-muted">{label}</dt>
      <dd className="text-ink tabular-nums">{value}</dd>
    </div>
  );
}

/** Strip metrik ringkas: satu baris bersekat, bukan empat kartu. */
export function OverviewMetrics({ metrics }: { metrics: OverviewMetric[] }) {
  return (
    <section
      aria-label="Ringkasan provider"
      className="grid grid-cols-2 divide-border rounded-lg border border-border bg-surface sm:grid-cols-4 sm:divide-x"
    >
      {metrics.map((m) => (
        <MetricCell key={m.label} m={m} />
      ))}
    </section>
  );
}

/** Kartu metrik ringkas: nilai besar, label kecil, hint pendukung. */
function MetricCell({ m }: { m: OverviewMetric }) {
  const zero = m.state === "ready" && m.value === 0;
  return (
    <div className="px-4 py-3.5">
      <p className="text-[11.5px] font-medium text-muted">{m.label}</p>
      <p className="mt-1 truncate text-[24px] leading-8 font-semibold tracking-tight tabular-nums text-ink">
        {m.state === "pending" ? (
          <Skeleton className="mt-2 h-6 w-20" />
        ) : m.state === "unavailable" ? (
          <span className="text-faint">—</span>
        ) : zero ? (
          <span className="text-faint">0</span>
        ) : (
          <AnimatedNumber value={m.value ?? 0} format={m.format} />
        )}
      </p>
      <p className="mt-0.5 truncate text-[11.5px] text-faint" title={m.hint}>
        {m.state === "unavailable" ? "Tidak tersedia" : m.hint}
      </p>
    </div>
  );
}

export function SmallMetric({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: ReactNode;
  hint: string;
  tone?: "success" | "warning" | "danger";
}) {
  const color =
    tone === "success"
      ? "text-success"
      : tone === "warning"
        ? "text-warning"
        : tone === "danger"
          ? "text-danger"
          : "text-ink";
  return (
    <div className="min-w-0">
      <p className="text-[11px] text-muted">{label}</p>
      <p
        className={cn("mt-0.5 text-[15px] leading-5 font-semibold tabular-nums", color)}
      >
        {value}
      </p>
      <p className="truncate text-[11px] text-faint" title={hint}>
        {hint}
      </p>
    </div>
  );
}
