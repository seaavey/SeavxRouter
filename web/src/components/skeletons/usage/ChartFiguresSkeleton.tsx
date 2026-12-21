import { Skeleton } from "@/components/ui";
import cn from "@/lib/cn";

/**
 * Chart-shaped placeholder that mirrors LineChart's internal geometry:
 * y-axis label column (52px), plot area with five grid lines, the same
 * 28px bottom band for x labels, a soft area/line, and the figure's total
 * height in px. Only the outer box carries an inline height so the layout
 * stays exactly as tall as the real chart.
 */
function ChartPlotSkeleton({ height }: { height: number }) {
  return (
    <div className="relative w-full" style={{ height }} aria-hidden="true">
      {/* Grid lines, aligned with LineChart's padding (top 10, left 52,
          right 14, bottom 28). */}
      <div className="absolute top-2.5 right-[14px] bottom-7 left-[52px] flex flex-col justify-between">
        {Array.from({ length: 5 }).map((_, i) => (
          <span key={i} className="h-px bg-border" />
        ))}
      </div>
      {/* Y-axis labels, right-aligned against the plot. */}
      <div className="absolute top-2.5 bottom-7 left-0 flex w-11 flex-col justify-between">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-2.5 w-7 self-end" />
        ))}
      </div>
      {/* Soft area + line, the same shape a loaded series would draw. */}
      <div className="absolute top-2.5 right-[14px] bottom-7 left-[52px]">
        <svg
          className="h-full w-full animate-pulse"
          viewBox="0 0 100 40"
          preserveAspectRatio="none"
        >
          <polygon
            points="0,40 0,26 12,22 25,30 38,14 50,18 63,8 75,16 88,6 100,12 100,40"
            fill="var(--color-surface-2)"
            opacity="0.45"
          />
          <polyline
            points="0,26 12,22 25,30 38,14 50,18 63,8 75,16 88,6 100,12"
            fill="none"
            stroke="var(--color-surface-2)"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      </div>
      {/* X-axis labels. */}
      <div className="absolute right-[14px] bottom-0 left-[52px] flex justify-between">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-2.5 w-5" />
        ))}
      </div>
    </div>
  );
}

/**
 * Placeholder for a card body made of LineChart figures: the caption row
 * (metric label left, bucket total right), a chart-shaped plot as tall as the
 * real chart, and the average/peak footnote under it. Heights match the
 * charts in UsageTrendCard, so the page does not jump when the data arrives.
 */
export default function ChartFiguresSkeleton({
  figures = [{ height: 180 }, { height: 150 }, { height: 150 }],
  footnote = true,
}: {
  /** One entry per figure; `height` is the plot height in px. */
  figures?: { height: number }[];
  footnote?: boolean;
}) {
  return (
    <>
      <div className="grid gap-x-5 gap-y-5 lg:grid-cols-2">
        {figures.map((figure, i) => (
          <figure key={i} className={cn("min-w-0", i === 0 && "lg:col-span-2")}>
            <figcaption className="mb-2 flex items-baseline justify-between gap-2">
              <Skeleton className="h-[18px] w-12" />
              <Skeleton className="h-[18px] w-16" />
            </figcaption>
            <ChartPlotSkeleton height={figure.height} />
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-4 w-24" />
            </div>
          </figure>
        ))}
      </div>
      {footnote && (
        <div className="mt-3">
          <Skeleton className="h-4 w-full max-w-md" />
        </div>
      )}
    </>
  );
}
