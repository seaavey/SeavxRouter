import type { ReactNode } from "react";
import cn from "@/lib/cn";

// ---------------------------------------------------------------------------
// Kerangka halaman
// ---------------------------------------------------------------------------

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[17px] font-semibold tracking-tight text-ink">
          {title}
        </h1>
        {description && (
          <p className="mt-0.5 text-[13px] text-muted">{description}</p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}

export function Card({
  title,
  subtitle,
  actions,
  children,
  className = "",
  bodyClassName = "",
  titleSize = "sm",
}: {
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  /** 'lg' memperbesar judul untuk card utama yang perlu menonjol. */
  titleSize?: "sm" | "lg";
}) {
  return (
    <section
      className={cn(
        "rounded-xl border border-border bg-surface",
        className,
      )}
    >
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="min-w-0 text-left">
            {title && (
              <h2
                className={
                  titleSize === "lg"
                    ? "text-[15px] leading-5 font-semibold tracking-tight text-ink"
                    : "text-[13px] font-semibold text-ink"
                }
              >
                {title}
              </h2>
            )}
            {subtitle && (
              <p className="mt-0.5 text-[12px] text-muted">{subtitle}</p>
            )}
          </div>
          {actions}
        </header>
      )}
      <div className={cn("px-4 py-4", bodyClassName)}>{children}</div>
    </section>
  );
}

export function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-3">
      <p className="text-[12px] font-medium text-muted">{label}</p>
      <p className="mt-1 truncate text-[20px] leading-7 font-semibold tracking-tight text-ink tabular-nums">
        {value}
      </p>
      {hint && (
        <p
          className="mt-0.5 text-[11.5px] leading-4 text-faint text-pretty"
          title={typeof hint === "string" ? hint : undefined}
        >
          {hint}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Status & badge
// ---------------------------------------------------------------------------

export type Tone = "neutral" | "success" | "warning" | "danger" | "accent";

const BADGE_TONES: Record<Tone, string> = {
  neutral: "bg-surface-2 text-ink/70 ring-border-strong/70",
  success: "bg-success-soft text-success ring-success/25",
  warning: "bg-warning-soft text-warning ring-warning/25",
  danger: "bg-danger-soft text-danger ring-danger/25",
  accent: "bg-accent-soft text-accent ring-accent/25",
};

const DOT_TONES: Record<Tone, string> = {
  neutral: "bg-faint",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  accent: "bg-accent",
};

export function StatusDot({ tone = "neutral" }: { tone?: Tone }) {
  return (
    <span
      aria-hidden="true"
      className={cn("h-1.5 w-1.5 shrink-0 rounded-full", DOT_TONES[tone])}
    />
  );
}

export function Badge({
  tone = "neutral",
  mono = false,
  children,
}: {
  tone?: Tone;
  /** Font mono untuk badge berisi kode/ID. */
  mono?: boolean;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-[3px] text-[11px] leading-4 font-semibold whitespace-nowrap ring-1 ring-inset",
        mono && "font-mono",
        BADGE_TONES[tone],
      )}
    >
      {children}
    </span>
  );
}
