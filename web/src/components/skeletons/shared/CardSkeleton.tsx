import type { ReactNode } from "react";
import cn from "@/lib/cn";

/**
 * Card-shaped skeleton shell shared across features: the bordered surface
 * card itself, with its height coming from the children. Each feature only
 * defines the placeholder lines inside it; extra classes (padding,
 * positioning) merge last via cn().
 */
export default function CardSkeleton({
  className,
  children,
}: {
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "rounded-xl border border-border bg-surface px-4 py-3",
        className,
      )}
    >
      {children}
    </div>
  );
}
