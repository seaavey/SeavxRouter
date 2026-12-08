import type { CSSProperties } from "react";
import cn from "@/lib/cn";

// ---------------------------------------------------------------------------
// Skeleton
// ---------------------------------------------------------------------------

export default function Skeleton({
  className = "",
  style,
}: {
  className?: string;
  /** Lebar/tinggi dinamis, mis. untuk meniru kolom tabel dengan lebar tertentu. */
  style?: CSSProperties;
}) {
  return (
    <span
      aria-hidden="true"
      style={style}
      className={cn("block animate-pulse rounded bg-surface-2", className)}
    />
  );
}
