import { Skeleton } from "@/components/ui";
import cn from "@/lib/cn";

/**
 * Placeholder for a label/value grid: each cell is a small label line over a
 * value line. `cols: 3` switches to the wider three-column layout.
 */
export default function KeyValueSkeleton({
  rows = 4,
  cols = 2,
}: {
  rows?: number;
  cols?: number;
}) {
  return (
    <dl
      className={cn(
        "grid gap-x-4 gap-y-3",
        cols === 3 ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2",
      )}
      role="status"
    >
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i}>
          <Skeleton className="h-3 w-20" />
          <Skeleton className="mt-1.5 h-4 w-24" />
        </div>
      ))}
    </dl>
  );
}
