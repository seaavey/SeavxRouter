import { Skeleton } from "@/components/ui";
import CardSkeleton from "@/components/skeletons/shared/CardSkeleton";
import ChartFiguresSkeleton from "./ChartFiguresSkeleton";
import UsageBreakdownSkeleton from "./UsageBreakdownSkeleton";

/**
 * Body placeholder for /usage below the KPI row while the first request is in
 * flight: the trend card and the breakdown card in the same order and spacing
 * as the loaded page, so nothing shifts when the data arrives. The KPI row has
 * its own skeleton (UsageStatsSkeleton), so it is not repeated here.
 *
 * Card padding is kept off the shell (!px-0 !py-0) because the real Card puts
 * the header's border edge-to-edge and pads only the body; matching that is
 * what keeps the header height and divider position identical.
 */
export default function UsagePageSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-busy="true">
      <span className="sr-only">Loading usage…</span>

      {/* Usage trend: header title/subtitle + three chart figures. */}
      <CardSkeleton className="!px-0 !py-0">
        <div className="border-b border-border px-4 py-3">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="mt-0.5 h-[18px] w-48" />
        </div>
        <div className="px-4 py-4">
          <ChartFiguresSkeleton />
        </div>
      </CardSkeleton>

      {/* Usage breakdown: header with the grouping select + table. */}
      <CardSkeleton className="!px-0 !py-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="min-w-0">
            <Skeleton className="h-5 w-36" />
            <Skeleton className="mt-0.5 h-[18px] w-40" />
          </div>
          <Skeleton className="h-7 w-[120px] rounded-md" />
        </div>
        <UsageBreakdownSkeleton />
      </CardSkeleton>
    </div>
  );
}
