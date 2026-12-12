import type { ReactNode } from "react";

/**
 * Numbered settings section: the heading line (number, title, hint) and
 * the panel body. The section list itself is rendered once by the page,
 * not repeated per section.
 */
export default function SettingsSection({
  index,
  total,
  id,
  title,
  hint,
  plain = false,
  children,
  bodyClassName = "",
}: {
  index: number;
  total: number;
  id: string;
  title: string;
  hint?: string;
  /** Render the body without the panel frame (the child brings its own). */
  plain?: boolean;
  children: ReactNode;
  bodyClassName?: string;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-20">
      <div className="mb-2.5 flex items-baseline gap-2.5">
        <span className="font-mono text-[11px] text-faint tabular-nums">
          {String(index).padStart(2, "0")}
          <span className="text-faint/60">/{String(total).padStart(2, "0")}</span>
        </span>
        <div className="min-w-0">
          <h2
            id={`${id}-title`}
            className="text-[14px] font-semibold tracking-tight text-ink"
          >
            {title}
          </h2>
          {hint && <p className="mt-0.5 text-[12px] text-muted">{hint}</p>}
        </div>
      </div>
      <div
        className={
          plain
            ? bodyClassName
            : `overflow-hidden rounded-xl border border-border bg-surface ${bodyClassName}`
        }
      >
        {children}
      </div>
    </section>
  );
}
