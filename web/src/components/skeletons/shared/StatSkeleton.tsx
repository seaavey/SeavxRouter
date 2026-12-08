import { Skeleton } from "@/components/ui";
import CardSkeleton from "./CardSkeleton";

/** Placeholder for one stat card: label line, value line, hint line. */
export default function StatSkeleton() {
  return (
    <CardSkeleton>
      <Skeleton className="h-3.5 w-20" />
      <Skeleton className="mt-2 h-6 w-24" />
      <Skeleton className="mt-2 h-3 w-28" />
    </CardSkeleton>
  );
}
