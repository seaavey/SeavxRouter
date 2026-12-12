import { Skeleton } from "@/components/ui";
import CardSkeleton from "@/components/skeletons/shared/CardSkeleton";

/**
 * Kerangka halaman Playground saat katalog model belum tersedia. Meniru
 * layout aslinya: panel Request di kiri (judul, pilih model, system prompt,
 * baris parameter, switch streaming) dan panel Percakapan di kanan (thread
 * riwayat + composer), jadi tidak ada lonjakan layout saat data tiba.
 */
export default function PlaygroundSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      className="grid gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] xl:items-start"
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
          <div className="border-t border-border pt-3">
            <Skeleton className="h-3 w-16" />
          </div>
          <div className="flex items-center gap-3 border-t border-border pt-3">
            <div className="min-w-0 flex-1">
              <Skeleton className="h-3 w-16" />
              <Skeleton className="mt-1 h-3 w-44" />
            </div>
            <Skeleton className="h-5 w-9 rounded-full" />
          </div>
        </div>
      </CardSkeleton>

      <CardSkeleton className="min-w-0 px-0 py-0">
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="min-w-0">
            <Skeleton className="h-3.5 w-20" />
            <Skeleton className="mt-1 h-3 w-52" />
          </div>
          <Skeleton className="h-7 w-16 rounded-md" />
        </div>
        <div className="space-y-3 px-4 py-3">
          <div className="flex justify-end">
            <Skeleton className="h-9 w-2/3 rounded-lg" />
          </div>
          <div className="space-y-2">
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-11/12" />
            <Skeleton className="h-3 w-4/5" />
          </div>
          <div className="flex items-center gap-3">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-3 w-10" />
            <Skeleton className="h-3 w-24" />
          </div>
        </div>
        <div className="border-t border-border px-4 py-3">
          <Skeleton className="h-16 w-full rounded-lg" />
          <div className="mt-2 flex items-center gap-2">
            <Skeleton className="h-3 w-48" />
            <Skeleton className="ml-auto h-8 w-20 rounded-lg" />
          </div>
        </div>
      </CardSkeleton>
    </div>
  );
}
