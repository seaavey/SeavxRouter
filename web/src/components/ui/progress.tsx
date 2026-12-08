import type { HTMLAttributes } from "react";
import cn from "@/lib/cn";

/**
 * Thin progress bar (quota/usage meters). `value` is a percentage,
 * clamped to 0–100 for the fill; `aria-valuenow` is omitted when value
 * is undefined (unknown measurement). Override the track via
 * `className` and the fill color via `indicatorClassName` — both merge
 * through cn(), so caller classes win conflicts.
 */
export default function Progress({
  value,
  className,
  indicatorClassName,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  value?: number;
  indicatorClassName?: string;
}) {
  const clamped = value === undefined ? 0 : Math.min(100, Math.max(0, value));
  return (
    <div
      {...props}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value === undefined ? undefined : Math.round(clamped)}
      className={cn(
        "relative h-1 w-full overflow-hidden rounded-full bg-surface-2",
        className,
      )}
    >
      <div
        className={cn(
          "h-full rounded-full bg-accent transition-[width] duration-500",
          indicatorClassName,
        )}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}
