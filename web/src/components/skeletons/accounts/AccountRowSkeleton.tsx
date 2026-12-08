import { Skeleton } from "@/components/ui";

/**
 * Skeleton untuk satu baris akun: bentuknya sama persis dengan `AccountRow`
 * (judul + status, metadata dua kolom, satu bar kuota) supaya tata letak tidak
 * meloncat saat data asli menggantikan placeholder. Padding barisnya sama
 * dengan `ROW_CLS` di `components/AccountRow.tsx` agar tingginya sama.
 */
export default function AccountRowSkeleton({
  compact = false,
}: {
  compact?: boolean;
}) {
  return (
    <li className={compact ? "py-2.5" : "px-4 py-3.5"} aria-hidden="true">
      <div className="flex items-start justify-between gap-4">
        <Skeleton className="h-[15px] w-44 max-w-[55%]" />
        <Skeleton className="h-[13px] w-16" />
      </div>
      <div className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="flex items-baseline gap-2">
            <Skeleton className="h-[11px] w-[72px]" />
            <Skeleton className="h-[11px] w-24 max-w-[40%]" />
          </div>
        ))}
      </div>
      <div className="mt-2.5 space-y-1.5">
        {Array.from({ length: 2 }).map((_, i) => (
          <div key={i} className="flex items-center gap-2.5">
            <Skeleton className="h-[10px] w-8" />
            <Skeleton className="h-1 flex-1 rounded-full" />
            <Skeleton className="h-[11px] w-[52px]" />
          </div>
        ))}
      </div>
    </li>
  );
}
