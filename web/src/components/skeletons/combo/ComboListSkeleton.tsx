import { Skeleton } from "@/components/ui";

/**
 * Placeholder for the combo list while combos load. Mirrors a collapsed
 * ComboRow line by line inside the same card body: the divided rows, the
 * chevron + name + member count + member preview (hidden below md), and
 * the two small icon actions on the right, so the card does not jump when
 * the real rows replace it.
 */
export default function ComboListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div role="status">
      <span className="sr-only">Loading…</span>
      <ul className="divide-y divide-border">
        {Array.from({ length: rows }).map((_, i) => (
          <li key={i} className="px-1 py-1 pr-2 sm:pr-3">
            <div className="flex items-center gap-1.5">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 px-1.5 py-1.5">
                <Skeleton className="h-4 w-4 shrink-0" />
                <Skeleton className="h-[15px] w-20 shrink-0" />
                <Skeleton className="h-3 w-10 shrink-0" />
                <Skeleton className="hidden h-3 min-w-0 flex-1 md:block" />
                <span className="basis-full pl-5.5 md:hidden">
                  <Skeleton className="h-3 w-2/3" />
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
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
