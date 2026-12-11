import { Skeleton } from "@/components/ui";
import CardSkeleton from "@/components/skeletons/shared/CardSkeleton";
import ChartFiguresSkeleton from "./ChartFiguresSkeleton";
import UsageBreakdownSkeleton from "./UsageBreakdownSkeleton";

/**
 * Body placeholder for /usage below the KPI row while the first request is in
 * flight: the trend card and the breakdown card in the same order and spacing
 * as the loaded page, so nothing shifts when the data arrives. The KPI row has
 * its own skeleton (UsageStatsSkeleton), so it is not repeated here.
 */
export default function UsagePageSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-busy="true">
      <span className="sr-only">Memuat pemakaian…</span>

      {/* Tren pemakaian: header judul/subjudul + tiga figure grafik. */}
      <CardSkeleton className="px-4 py-4">
        <div className="mb-4 border-b border-border pb-3">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="mt-1.5 h-3 w-48" />
        </div>
        <ChartFiguresSkeleton />
      </CardSkeleton>

      {/* Rincian pemakaian: header dengan select pengelompokan + tabel. */}
      <CardSkeleton className="!px-0 !py-0">
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div>
            <Skeleton className="h-4 w-36" />
            <Skeleton className="mt-1.5 h-3 w-40" />
          </div>
          <Skeleton className="h-7 w-[132px] rounded-md" />
        </div>
        <UsageBreakdownSkeleton />
      </CardSkeleton>
    </div>
  );
}
