import { useState, type CSSProperties, type MouseEvent } from "react";
import type { LogBucket } from "@/lib/apiTypes";
import {
  AnimatedNumber,
  fmtClock,
  fmtCompact,
  fmtDate,
  fmtDuration,
  fmtNum,
  fmtPercent,
  fmtTime,
} from "@/components/ui";
import cn from "@/lib/cn";

const WIDTH = 720;
const HEIGHT = 168;
const PAD_LEFT = 36;
const PAD_RIGHT = 40;
const PAD_TOP = 10;
const PAD_BOTTOM = 22;

type SegmentKey = "successful" | "client_errors" | "server_errors" | "other";

const SEGMENTS: {
  key: SegmentKey;
  label: string;
  color: string;
}[] = [
  { key: "successful", label: "2xx", color: "var(--color-accent)" },
  { key: "client_errors", label: "4xx", color: "var(--color-warning)" },
  { key: "server_errors", label: "5xx", color: "var(--color-danger)" },
  { key: "other", label: "Lainnya", color: "var(--color-faint)" },
];

type MetricKey = "latency" | "errorRate" | "tokens";

const METRICS: { key: MetricKey; label: string }[] = [
  { key: "latency", label: "Latency rata-rata" },
  { key: "errorRate", label: "Error rate" },
  { key: "tokens", label: "Token" },
];

function metricValue(bucket: LogBucket, metric: MetricKey): number {
  switch (metric) {
    case "errorRate":
      return bucket.total > 0
        ? ((bucket.client_errors + bucket.server_errors) / bucket.total) * 100
        : 0;
    case "tokens":
      return bucket.total_tokens;
    default:
      return bucket.avg_duration_ms;
  }
}

function formatMetric(value: number, metric: MetricKey): string {
  switch (metric) {
    case "errorRate":
      return fmtPercent(value);
    case "tokens":
      return fmtCompact(value);
    default:
      return fmtDuration(value);
  }
}

/**
 * Panel tren Logs yang interaktif: bar bertumpuk per bucket waktu dengan
 * porsi status yang bisa disembunyikan lewat legenda, garis metrik terpilih
 * (latency rata-rata / error rate / token), tooltip mengikuti kursor, dan
 * animasi bar setiap data baru masuk. Bucket datang dari agregasi server.
 */
export default function LogsChart({ buckets }: { buckets: LogBucket[] }) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<SegmentKey>>(new Set());
  const [metric, setMetric] = useState<MetricKey>("latency");

  const total = buckets.reduce((sum, b) => sum + b.total, 0);

  if (buckets.length === 0 || total === 0) {
    return (
      <div className="border-b border-border px-3 py-6 text-center text-[12px] text-muted">
        Tidak ada data untuk ditampilkan pada chart.
      </div>
    );
  }

  const visibleTotal = (b: LogBucket) =>
    SEGMENTS.reduce((sum, s) => (hidden.has(s.key) ? sum : sum + b[s.key]), 0);

  const maxCount = Math.max(1, ...buckets.map(visibleTotal));
  const lineValues = buckets.map((b) => metricValue(b, metric));
  const maxLine = Math.max(1, ...lineValues);
  const innerWidth = WIDTH - PAD_LEFT - PAD_RIGHT;
  const innerHeight = HEIGHT - PAD_TOP - PAD_BOTTOM;
  const slot = innerWidth / buckets.length;
  const barWidth = Math.max(2, slot * 0.62);

  const centerX = (i: number) => PAD_LEFT + slot * i + slot / 2;
  const yForCount = (value: number) =>
    PAD_TOP + innerHeight - (value / maxCount) * innerHeight;
  const yForLine = (value: number) =>
    PAD_TOP + innerHeight - (value / maxLine) * innerHeight;

  const latencyPoints = buckets
    .map((b, i) => (b.total > 0 ? `${centerX(i)},${yForLine(lineValues[i])}` : null))
    .filter((p): p is string => p !== null)
    .join(" ");

  const spanMs = Date.parse(buckets[buckets.length - 1].start) - Date.parse(buckets[0].start);
  const formatLabel = (b: LogBucket) =>
    spanMs > 2 * 24 * 60 * 60_000 ? fmtDate(b.start) : fmtClock(b.start);

  const labelIndexes = [...new Set([
    0,
    Math.floor(buckets.length * 0.25),
    Math.floor(buckets.length * 0.5),
    Math.floor(buckets.length * 0.75),
    buckets.length - 1,
  ])];

  const hovered = hoverIndex !== null ? buckets[hoverIndex] : undefined;
  const hoverPct = hoverIndex !== null ? (centerX(hoverIndex) / WIDTH) * 100 : 0;

  const handleMouseMove = (e: MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width === 0) return;
    const xUser = ((e.clientX - rect.left) / rect.width) * WIDTH;
    const idx = Math.floor((xUser - PAD_LEFT) / slot);
    setHoverIndex(Math.min(buckets.length - 1, Math.max(0, idx)));
  };

  const toggleSegment = (key: SegmentKey) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const metricLabel = METRICS.find((m) => m.key === metric)?.label ?? "";

  return (
    <section
      aria-label="Tren request per waktu"
      className="space-y-1.5 border-b border-border px-3 py-2.5"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <p className="text-[12px] font-medium text-ink">
          Tren request{" "}
          <span className="font-normal text-muted">
            · <AnimatedNumber value={total} format={fmtNum} /> pada rentang
            ini, mengikuti filter provider/status/waktu
          </span>
        </p>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {SEGMENTS.map((s) => {
            const isHidden = hidden.has(s.key);
            return (
              <button
                key={s.key}
                type="button"
                aria-pressed={!isHidden}
                title={isHidden ? `Tampilkan ${s.label}` : `Sembunyikan ${s.label}`}
                onClick={() => toggleSegment(s.key)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11px] text-muted transition-opacity hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                  isHidden && "opacity-40",
                )}
              >
                <span
                  aria-hidden="true"
                  className="h-2 w-2 rounded-sm"
                  style={{ background: s.color }}
                />
                {s.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div
          className="inline-flex gap-0.5 rounded-lg border border-border bg-surface p-0.5"
          role="group"
          aria-label="Metrik garis"
        >
          {METRICS.map((m) => (
            <button
              key={m.key}
              type="button"
              aria-pressed={metric === m.key}
              onClick={() => setMetric(m.key)}
              className={cn(
                "h-6 rounded-md px-2 text-[11px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                metric === m.key
                  ? "bg-surface-2 text-ink"
                  : "text-muted hover:text-ink",
              )}
            >
              {m.label}
            </button>
          ))}
        </div>
        <span className="ml-auto hidden text-[11px] text-faint sm:inline">
          Klik legenda untuk sembunyikan seri · arahkan kursor ke bucket untuk
          detail
        </span>
      </div>

      <div className="relative">
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="h-auto w-full"
          role="img"
          aria-label={`${fmtNum(total)} request dalam ${buckets.length} bucket waktu; garis menunjukkan ${metricLabel.toLowerCase()} per bucket.`}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIndex(null)}
        >
          {/* Gridline atas/tengah + label sumbu kiri/kanan */}
          {[0, 0.5, 1].map((f) => (
            <line
              key={f}
              x1={PAD_LEFT}
              x2={PAD_LEFT + innerWidth}
              y1={PAD_TOP + innerHeight * (1 - f)}
              y2={PAD_TOP + innerHeight * (1 - f)}
              style={{ stroke: "var(--color-border)" }}
              strokeWidth="1"
              strokeDasharray={f === 0 ? undefined : "2 3"}
            />
          ))}
          <text x={PAD_LEFT - 6} y={PAD_TOP + 3} textAnchor="end" fontSize="9" style={{ fill: "var(--color-faint)" }}>
            {fmtNum(maxCount)}
          </text>
          <text x={PAD_LEFT - 6} y={PAD_TOP + innerHeight + 3} textAnchor="end" fontSize="9" style={{ fill: "var(--color-faint)" }}>
            0
          </text>
          <text x={PAD_LEFT + innerWidth + 6} y={PAD_TOP + 3} fontSize="9" style={{ fill: "var(--color-faint)" }}>
            {formatMetric(maxLine, metric)}
          </text>

          {/* Crosshair bucket yang sedang diarahkan */}
          {hoverIndex !== null && (
            <line
              x1={centerX(hoverIndex)}
              x2={centerX(hoverIndex)}
              y1={PAD_TOP}
              y2={PAD_TOP + innerHeight}
              style={{ stroke: "var(--color-muted)" }}
              strokeWidth="1"
              strokeDasharray="3 3"
            />
          )}

          {/* Bar bertumpuk per bucket */}
          {buckets.map((bucket, i) => {
            let cumulative = 0;
            const dimmed = hoverIndex !== null && hoverIndex !== i;
            return (
              <g
                key={bucket.start}
                tabIndex={0}
                role="img"
                aria-label={`${fmtTime(bucket.start)}, ${fmtNum(bucket.total)} request`}
                onFocus={() => setHoverIndex(i)}
                onBlur={() => setHoverIndex(null)}
                onKeyDown={(e) => {
                  // Same arrow/Home/End walk as the LineChart tooltip: focus
                  // lands on one bucket, the keys move the hover marker.
                  if (e.key === "ArrowRight") {
                    e.preventDefault();
                    setHoverIndex(Math.min(buckets.length - 1, i + 1));
                  } else if (e.key === "ArrowLeft") {
                    e.preventDefault();
                    setHoverIndex(Math.max(0, i - 1));
                  } else if (e.key === "Home") {
                    e.preventDefault();
                    setHoverIndex(0);
                  } else if (e.key === "End") {
                    e.preventDefault();
                    setHoverIndex(buckets.length - 1);
                  } else if (e.key === "Escape") {
                    setHoverIndex(null);
                  }
                }}
                className="animate-chart-bar-in [transform-box:fill-box] [transform-origin:50%_100%] outline-none motion-reduce:animate-none"
                style={{ opacity: dimmed ? 0.45 : 1, transition: "opacity 200ms ease" }}
              >
                {SEGMENTS.map((segment) => {
                  if (hidden.has(segment.key)) return null;
                  const value = bucket[segment.key];
                  if (value === 0) return null;
                  const rectY = yForCount(cumulative + value);
                  const rectHeight = Math.max(1, yForCount(cumulative) - rectY);
                  cumulative += value;
                  return (
                    <rect
                      key={segment.key}
                      className="log-chart-rect"
                      x={centerX(i) - barWidth / 2}
                      width={barWidth}
                      style={
                        {
                          fill: segment.color,
                          height: rectHeight,
                          y: rectY,
                        } as CSSProperties
                      }
                    />
                  );
                })}
              </g>
            );
          })}

          {/* Garis metrik terpilih */}
          {latencyPoints && (
            <>
              <polyline
                points={latencyPoints}
                fill="none"
                style={{ stroke: "var(--color-muted)" }}
                strokeWidth="1.5"
                strokeDasharray="3 2"
                strokeLinejoin="round"
              />
              {buckets.map((b, i) =>
                b.total > 0 ? (
                  <circle
                    key={b.start}
                    cx={centerX(i)}
                    cy={yForLine(lineValues[i])}
                    r="2"
                    style={{ fill: "var(--color-muted)" }}
                  />
                ) : null,
              )}
              {hoverIndex !== null && buckets[hoverIndex]?.total > 0 && (
                <circle
                  cx={centerX(hoverIndex)}
                  cy={yForLine(lineValues[hoverIndex])}
                  r="3.5"
                  style={{
                    fill: "var(--color-surface)",
                    stroke: "var(--color-muted)",
                  }}
                  strokeWidth="1.5"
                />
              )}
            </>
          )}

          {/* Label sumbu waktu, disebar merata */}
          {labelIndexes.map((i) => (
            <text
              key={i}
              x={centerX(i)}
              y={HEIGHT - 6}
              textAnchor="middle"
              fontSize="9"
              style={{ fill: "var(--color-faint)" }}
            >
              {formatLabel(buckets[i])}
            </text>
          ))}
        </svg>

        {hovered && (
          <div
            className="pointer-events-none absolute top-1 z-10 w-44 -translate-x-1/2 rounded-lg border border-border bg-surface px-2.5 py-2 shadow-md"
            style={{
              left: `clamp(92px, ${hoverPct}%, calc(100% - 92px))`,
            }}
          >
            <p className="text-[11px] font-medium text-ink">
              {fmtTime(hovered.start)}
            </p>
            <dl className="mt-1 space-y-0.5 text-[11px]">
              <TipRow label="Total" value={fmtNum(hovered.total)} />
              <TipRow label="2xx" value={fmtNum(hovered.successful)} color="var(--color-accent)" />
              <TipRow label="4xx" value={fmtNum(hovered.client_errors)} color="var(--color-warning)" />
              <TipRow label="5xx" value={fmtNum(hovered.server_errors)} color="var(--color-danger)" />
              {hovered.other > 0 && (
                <TipRow label="Lainnya" value={fmtNum(hovered.other)} color="var(--color-faint)" />
              )}
              <TipRow
                label="Error rate"
                value={fmtPercent(metricValue(hovered, "errorRate"))}
              />
              <TipRow label="Token" value={fmtNum(hovered.total_tokens)} />
              <TipRow
                label="Latency rata-rata"
                value={fmtDuration(hovered.avg_duration_ms)}
              />
            </dl>
          </div>
        )}
      </div>
    </section>
  );
}

function TipRow({
  label,
  value,
  color,
}: {
  label: string;
  value: string;
  color?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="inline-flex items-center gap-1.5 text-muted">
        {color && (
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 rounded-sm"
            style={{ background: color }}
          />
        )}
        {label}
      </dt>
      <dd className="font-mono text-ink tabular-nums">{value}</dd>
    </div>
  );
}
