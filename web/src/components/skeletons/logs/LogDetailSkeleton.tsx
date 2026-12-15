import Skeleton from "@/components/ui/skeleton";

// Mirrors LogDetailPage's loaded layout: header (ID + status pill + meta
// line), then the Request and Performance sections, each a label grid.
// The generic KeyValueSkeleton cannot stand in for it because this page
// has section labels and a header block.

function MetaSkeleton() {
  return (
    <div>
      <Skeleton className="h-3 w-14" />
      <Skeleton className="mt-1.5 h-4 w-24" />
    </div>
  );
}

function SectionSkeleton({
  labelWidth,
  cells,
}: {
  labelWidth: string;
  cells: number;
}) {
  return (
    <section className="space-y-2 border-t border-border pt-4">
      <Skeleton className={`h-3 ${labelWidth}`} />
      <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
        {Array.from({ length: cells }).map((_, i) => (
          <MetaSkeleton key={i} />
        ))}
      </div>
    </section>
  );
}

export default function LogDetailSkeleton() {
  return (
    <div className="space-y-5" role="status">
      <span className="sr-only">Loading log details…</span>
      <header className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="h-5 w-72 max-w-full" />
          <Skeleton className="h-5 w-14 rounded-md" />
        </div>
        <Skeleton className="h-3 w-80 max-w-full" />
      </header>
      <SectionSkeleton labelWidth="w-16" cells={6} />
      <SectionSkeleton labelWidth="w-24" cells={9} />
    </div>
  );
}
