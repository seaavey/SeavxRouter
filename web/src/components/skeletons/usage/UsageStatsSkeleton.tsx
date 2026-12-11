import { Skeleton } from "@/components/ui";
import CardSkeleton from "@/components/skeletons/shared/CardSkeleton";

/**
 * Placeholder for the Usage KPI grid: four stat cards with the same padding
 * and line heights as `Stat` (label 12px, value 20px/28px, hint 11.5px/16px),
 * so the row keeps its real height while the totals load.
 */
export default function UsageStatsSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {Array.from({ length: 4 }).map((_, i) => (
        <CardSkeleton key={i} className="px-4 py-3">
          <Skeleton className="h-[15px] w-24" />
          <Skeleton className="mt-1 h-7 w-28" />
          <Skeleton className="mt-0.5 h-4 w-32" />
        </CardSkeleton>
      ))}
    </div>
  );
}
