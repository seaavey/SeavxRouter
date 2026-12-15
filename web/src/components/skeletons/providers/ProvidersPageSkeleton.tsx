import { Skeleton } from "@/components/ui";
import CardSkeleton from "@/components/skeletons/shared/CardSkeleton";
import ProviderTableSkeleton from "./ProviderTableSkeleton";

/**
 * Kerangka halaman Providers saat data belum tersedia. Susunannya meniru
 * layout asli baris per baris: empat kartu ringkasan status, baris pencarian +
 * filter auth + refresh, tabel provider (kolom dan tinggi baris sama), lalu
 * footer pagination. Dengan begitu tidak ada lonjakan layout saat data tiba.
 */
export default function ProvidersPageSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-busy="true">
      <span className="sr-only">Loading providers…</span>

      {/* Kartu ringkasan: padding dan tinggi sama (label 11.5px, angka
          22px/28px); garis aksen atas tetap ada tapi tidak ikut berdenyut. */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <CardSkeleton
            key={i}
            className="relative overflow-hidden px-3.5"
          >
            <span
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-[3px] bg-surface-2"
            />
            <Skeleton className="h-[15px] w-20" />
            <Skeleton className="mt-1 h-7 w-10" />
          </CardSkeleton>
        ))}
      </div>

      {/* Pencarian (h-10), segmented auth, dan tombol refresh. */}
      <div className="flex flex-wrap items-center gap-2">
        <Skeleton className="h-10 min-w-[200px] flex-1 rounded-xl" />
        <Skeleton className="h-10 w-[210px] rounded-xl" />
        <Skeleton className="h-10 w-10 shrink-0 rounded-xl" />
      </div>

      {/* Tabel provider: kolom, padding sel, dan kolom responsif mengikuti
          tabel asli (models md+, accounts lg+). */}
      <div className="overflow-hidden rounded-xl border border-border bg-surface">
        <ProviderTableSkeleton />
      </div>
    </div>
  );
}
