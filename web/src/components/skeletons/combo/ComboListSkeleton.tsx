import { Skeleton } from "@/components/ui";

/**
 * Placeholder for the combo list while combos load. Mirrors a collapsed
 * ComboRow line by line inside the same borderless card body: the divided
 * rows, the chevron + name + member count + member preview (large screens
 * only), and the two small icon actions on the right, so the card does not
 * jump when the real rows replace it.
 */
export default function ComboListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div role="status">
      <span className="sr-only">Memuat…</span>
      <ul className="divide-y divide-border">
        {Array.from({ length: rows }).map((_, i) => (
          <li key={i} className="px-4 py-2.5">
            <div className="flex items-center gap-1.5">
              <div className="flex min-w-0 flex-1 items-center gap-2 px-1 py-0.5">
                <Skeleton className="h-3.5 w-3.5 shrink-0" />
                <Skeleton className="h-[15px] w-20 shrink-0" />
                <Skeleton className="h-3 w-10 shrink-0" />
                <Skeleton className="hidden h-3 max-w-sm min-w-0 flex-1 lg:block" />
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Skeleton className="h-6 w-6 rounded-md" />
                <Skeleton className="h-6 w-6 rounded-md" />
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
