import { Skeleton } from "@/components/ui";
import cn from "@/lib/cn";

interface SkeletonCol {
  /** Lebar tetap (px) atau persentase string. */
  w: number | string;
  maxW?: number;
  right?: boolean;
  /** Kelas responsif, mis. 'hidden sm:block', mengikuti kolom tabel asli. */
  hidden?: string;
}

/**
 * Placeholder tabel Models/Recent requests. Kolomnya mengikuti tabel asli
 * dan barisnya berbagi tinggi `py-1.5` + `border-t`, jadi posisi kartu di
 * bawahnya tidak bergeser saat data tiba.
 */
export default function TableRowsSkeleton({
  rows,
  cols,
}: {
  rows: number;
  cols: SkeletonCol[];
}) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: rows }).map((_, r) => (
        <div
          key={r}
          className="flex items-center gap-4 border-t border-border px-4 py-1.5"
        >
          {cols.map((c, i) => (
            <Skeleton
              key={i}
              className={cn(
                "h-[15px] shrink-0",
                c.hidden,
                c.right && "ml-auto",
              )}
              style={{ width: c.w, maxWidth: c.maxW }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
