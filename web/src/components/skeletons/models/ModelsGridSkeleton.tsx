import { Skeleton } from "@/components/ui";
import CardSkeleton from "@/components/skeletons/shared/CardSkeleton";

/**
 * Kerangka grid katalog model. Meniru ModelCard (judul mono + baris nama,
 * dua badge, lalu garis pemisah dengan dua ikon aksi dan tombol visibilitas),
 * jadi grid tidak melompat saat katalog selesai dimuat.
 */
export default function ModelsGridSkeleton({
  cards = 8,
}: {
  cards?: number;
}) {
  return (
    <div
      className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
      role="status"
    >
      <span className="sr-only">Memuat katalog model…</span>
      {Array.from({ length: cards }).map((_, i) => (
        <CardSkeleton key={i}>
          <Skeleton className="h-3.5 w-2/3" />
          <Skeleton className="mt-1 h-3 w-1/2" />
          <div className="mt-2 flex gap-1.5">
            <Skeleton className="h-[18px] w-14 rounded-md" />
            <Skeleton className="h-[18px] w-16 rounded-md" />
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-border/50 pt-2">
            <div className="flex gap-1">
              <Skeleton className="h-6 w-6 rounded-md" />
              <Skeleton className="h-6 w-6 rounded-md" />
            </div>
            <Skeleton className="h-7 w-20 rounded-md" />
          </div>
        </CardSkeleton>
      ))}
    </div>
  );
}
