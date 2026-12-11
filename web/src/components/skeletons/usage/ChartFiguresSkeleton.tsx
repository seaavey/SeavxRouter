import { Skeleton } from "@/components/ui";
import cn from "@/lib/cn";

/**
 * Placeholder for a card body made of LineChart figures: the caption row
 * (metric label left, bucket total right), a plot box as tall as the real
 * chart, and the average/peak footnote under it. Heights match the charts in
 * UsageTrendCard, so the page does not jump when the data arrives.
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
    <div className="grid gap-x-5 gap-y-5 lg:grid-cols-2">
      {figures.map((figure, i) => (
        <figure key={i} className={cn("min-w-0", i === 0 && "lg:col-span-2")}>
          <figcaption className="mb-2 flex items-baseline justify-between gap-2">
            <Skeleton className="h-[15px] w-12" />
            <Skeleton className="h-3 w-16" />
          </figcaption>
          <Skeleton
            className="w-full rounded-md"
            style={{ height: figure.height }}
          />
          <div className="mt-1.5 flex gap-1.5">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-3 w-24" />
          </div>
        </figure>
      ))}
      {footnote && (
        <div className="lg:col-span-2">
          <Skeleton className="h-3 w-full max-w-md" />
        </div>
      )}
    </div>
  );
}
