import { Skeleton } from "@/components/ui";

/**
 * Kerangka tabel akun: kepala dan baris tiruan dengan tinggi yang sama
 * seperti tabel asli (`py-1.5`, tombol detail 24px), supaya kartu tidak
 * meloncat saat data menggantikan placeholder.
 */
export default function AccountTableSkeleton() {
  return (
    <div className="overflow-x-auto" aria-hidden="true">
      <table className="w-full min-w-[460px] text-left">
        <thead>
          <tr className="border-b border-border">
            <th className="w-[160px] px-4 py-1.5 sm:w-[240px]"><Skeleton className="h-[15px] w-10" /></th>
            <th className="w-[110px] px-4 py-1.5 sm:w-[140px]"><Skeleton className="h-[15px] w-12" /></th>
            <th className="px-4 py-1.5"><Skeleton className="h-[15px] w-16" /></th>
            <th className="hidden w-[90px] px-4 py-1.5 sm:table-cell"><Skeleton className="ml-auto h-[15px] w-10" /></th>
            <th className="w-[40px] px-2 py-1.5"><Skeleton className="ml-auto h-6 w-6" /></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {Array.from({ length: 3 }).map((_, i) => (
            <tr key={i}>
              <td className="px-4 py-1.5"><Skeleton className="h-5 w-44 max-w-full" /></td>
              <td className="px-4 py-1.5"><Skeleton className="h-[17px] w-16" /></td>
              <td className="px-4 py-1.5">
                <div className="flex min-w-[120px] items-center gap-2.5 sm:min-w-[170px]">
                  <Skeleton className="h-1 min-w-[72px] flex-1 rounded-full" />
                  <Skeleton className="h-[17px] w-[52px] shrink-0" />
                </div>
              </td>
              <td className="hidden px-4 py-1.5 sm:table-cell"><Skeleton className="ml-auto h-[17px] w-10" /></td>
              <td className="px-2 py-1.5"><Skeleton className="ml-auto h-6 w-6" /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
