import { Skeleton } from "@/components/ui";
import { CELL_HIDDEN, HEADER_HIDDEN } from "@/pages/providers/Columns";
import cn from "@/lib/cn";

/**
 * Isi tabel provider: header, 10 baris, dan footer pagination. Dipakai oleh
 * kerangka halaman penuh dan saat muat ulang (di dalam kartu yang sama).
 */
export default function ProviderTableSkeleton() {
  return (
    <>
      <table className="w-full text-[13px]" aria-hidden="true">
        <thead>
          <tr className="border-b border-border text-left text-[11.5px] text-muted">
            <th className="px-3 py-2 font-medium whitespace-nowrap">
              <Skeleton className="h-3 w-14" />
            </th>
            <th className="px-3 py-2 font-medium">
              <Skeleton className="h-3 w-7" />
            </th>
            <th
              className={cn(
                "px-3 py-2 font-medium",
                HEADER_HIDDEN.models,
              )}
            >
              <Skeleton className="h-3 w-11" />
            </th>
            <th
              className={cn(
                "px-3 py-2 font-medium",
                HEADER_HIDDEN.accounts,
              )}
            >
              <Skeleton className="h-3 w-14" />
            </th>
            <th className="px-3 py-2 font-medium">
              <Skeleton className="h-3 w-10" />
            </th>
            <th className="px-3 py-2">
              <Skeleton className="ml-auto h-3 w-8" />
            </th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: 10 }).map((_, r) => (
            <tr key={r} className="border-b border-border last:border-0">
              <td className="px-3 py-2 align-middle">
                <div className="flex items-center gap-2.5">
                  <Skeleton className="h-7 w-7 shrink-0 rounded-[7px]" />
                  <Skeleton className="h-[15px] w-24" />
                </div>
              </td>
              <td className="px-3 py-2 align-middle">
                <Skeleton className="h-[19px] w-12 rounded-md" />
              </td>
              <td
                className={cn(
                  "px-3 py-2 align-middle",
                  CELL_HIDDEN.models,
                )}
              >
                <Skeleton className="h-3 w-6" />
              </td>
              <td
                className={cn(
                  "px-3 py-2 align-middle",
                  CELL_HIDDEN.accounts,
                )}
              >
                <Skeleton className="h-3 w-8" />
              </td>
              <td className="px-3 py-2 align-middle">
                <Skeleton className="h-[19px] w-[72px] rounded-md" />
              </td>
              <td className="px-3 py-2 align-middle">
                <div className="flex items-center justify-end gap-1">
                  <Skeleton className="h-7 w-7 rounded-md" />
                  <Skeleton className="h-7 w-14 rounded-md" />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Footer pagination: teks kiri, tombol halaman + select h-7 kanan. */}
      <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2">
        <Skeleton className="h-[15px] w-32" />
        <div className="ml-auto flex items-center gap-1.5">
          <Skeleton className="h-7 w-7 rounded-md" />
          <Skeleton className="h-7 w-7 rounded-md" />
          <Skeleton className="h-7 w-[96px] rounded-md" />
        </div>
      </div>
    </>
  );
}
