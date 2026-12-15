import { useState } from "react";
import { Check, Copy } from "lucide-react";
import cn from "@/lib/cn";

/**
 * Mono value with the value itself as the copy control: click to copy,
 * icon only hints on hover/focus and turns into a check for a moment.
 * Tooltip carries the full value, useful when it is truncated.
 */
export default function CopyValue({
  value,
  label,
  className = "",
}: {
  value: string;
  /** What the value is, for the accessible name: "Salin ${label} ${value}". */
  label: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title={copied ? "Tersalin" : `${value} · klik untuk menyalin`}
      aria-label={`Salin ${label}: ${value}`}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        });
      }}
      className={cn(
        "group inline-flex min-w-0 max-w-full items-center gap-1.5 rounded text-left font-mono text-[12.5px] focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
        className,
      )}
    >
      <span className="min-w-0 truncate transition-colors group-hover:text-accent">
        {value}
      </span>
      <span
        aria-hidden="true"
        className={cn(
          "shrink-0 transition-opacity",
          copied
            ? "text-success opacity-100"
            : "text-faint opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100",
        )}
      >
        {copied ? <Check size={11} /> : <Copy size={11} />}
      </span>
    </button>
  );
}
