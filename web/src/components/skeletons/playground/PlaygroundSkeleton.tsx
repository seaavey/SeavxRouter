import { Skeleton } from "@/components/ui";
import CardSkeleton from "@/components/skeletons/shared/CardSkeleton";

/**
 * Kerangka halaman Playground saat katalog model belum tersedia. Meniru
 * layout aslinya: dua kartu bersebelahan di layar lebar, kartu Request
 * (judul, pilih model, dua textarea, baris aksi) dan kartu Respons (header
 * status + area jawaban), jadi tidak ada lonjakan layout saat data tiba.
 */
export default function PlaygroundSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      className="grid gap-4 xl:grid-cols-2 xl:items-start"
    >
      <span className="sr-only">Memuat playground…</span>

      <CardSkeleton className="min-w-0 px-0 py-0">
        <div className="border-b border-border px-4 py-3">
          <Skeleton className="h-3.5 w-16" />
          <Skeleton className="mt-1 h-3 w-40" />
        </div>
        <div className="space-y-4 px-4 py-4">
          <div>
            <Skeleton className="h-3 w-20" />
            <Skeleton className="mt-1 h-8 w-full rounded-md" />
          </div>
          <div>
            <Skeleton className="h-3 w-24" />
            <Skeleton className="mt-1 h-14 w-full rounded-lg" />
            <Skeleton className="mt-1 h-3 w-48" />
          </div>
          <div>
            <Skeleton className="h-3 w-20" />
            <Skeleton className="mt-1 h-24 w-full rounded-lg" />
            <Skeleton className="mt-1 h-3 w-36" />
          </div>
          <div className="flex items-center gap-3 border-t border-border pt-3">
            <Skeleton className="h-4 w-4 rounded-[4px]" />
            <Skeleton className="h-3 w-16" />
            <Skeleton className="ml-auto h-8 w-20 rounded-lg" />
          </div>
        </div>
      </CardSkeleton>

      <CardSkeleton className="min-w-0 px-0 py-0">
        <div className="border-b border-border px-4 py-3">
          <Skeleton className="h-3.5 w-16" />
          <Skeleton className="mt-1 h-3 w-44" />
        </div>
        <div className="px-4 py-4">
          <Skeleton className="h-32 w-full rounded-lg" />
        </div>
      </CardSkeleton>
    </div>
  );
}
