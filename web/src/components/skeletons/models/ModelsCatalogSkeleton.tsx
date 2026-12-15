import { Skeleton } from "@/components/ui";

/**
 * Catalog skeleton matching the dense provider-grouped listing: a provider
 * header followed by model rows. Heights mirror the real rows so the page
 * does not jump when the catalog arrives.
 */
export default function ModelsCatalogSkeleton({
  groups = 3,
  rows = 3,
}: {
  groups?: number;
  rows?: number;
}) {
  return (
    <div role="status">
      <span className="sr-only">Loading model catalog…</span>
      <div className="divide-y divide-border">
        {Array.from({ length: groups }).map((_, g) => (
          <div key={g}>
            <div className="flex items-center gap-2 bg-surface-2/40 px-3 py-2">
              <Skeleton className="h-7 w-7 rounded-[7px]" />
              <Skeleton className="h-3 w-24" />
              <Skeleton className="ml-auto h-3 w-20" />
            </div>
            {Array.from({ length: rows }).map((_, r) => (
              <div
                key={r}
                className="flex min-h-10 items-center gap-2 border-t border-border px-3 py-2"
              >
                <Skeleton className="h-4 w-4 rounded-[4px]" />
                <Skeleton className="h-3.5 w-1/3" />
                <Skeleton className="ml-auto h-7 w-24 rounded-md" />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
