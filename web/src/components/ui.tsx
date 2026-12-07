import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { ApiError } from "../lib/api";

export function fmtNum(n: number | undefined | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return "—";
  return new Intl.NumberFormat("id-ID").format(n);
}
const usdFmt = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
export function fmtUsd(n: number | undefined | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return "—";
  return usdFmt.format(n);
}
// Perkiraan kurs untuk teks kecil biaya lokal (bukan kurs live).
const USD_TO_IDR = 16_800;
const idrFmt = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });
/** Biaya ringkas menurut bahasa browser: "Rp 7" untuk locale id, "$0,0004" untuk lainnya. */
export function fmtCostLocal(n: number | undefined | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return "—";
  if (isIndonesianLocale()) return `Rp ${idrFmt.format(n * USD_TO_IDR)}`;
  return `$${n.toFixed(4)}`;
}
export function isIndonesianLocale(): boolean {
  if (typeof navigator === "undefined") return false;
  const lang = navigator.languages?.[0] ?? navigator.language ?? "";
  return lang.toLowerCase().startsWith("id");
}
export function fmtBytes(n: number | undefined | null): string {
  if (n === undefined || n === null) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}
export function fmtTime(ts: string | undefined | null): string {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
}
/** Tanggal pendek tanpa jam: "6 Des 2026". */
export function fmtDate(ts: string | undefined | null): string {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleDateString("id-ID", { dateStyle: "medium" });
}
/** Jam:menit saja: "19.06". */
export function fmtClock(ts: string | undefined | null): string {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleTimeString("id-ID", { timeStyle: "short" });
}
export function fmtPercent(n: number | undefined | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return "—";
  return `${Math.round(n)}%`;
}
const compactFmt = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 });
/** Angka ringkas untuk teks kecil: 19,2 jt -> 19,2 M, 842 rb -> 842 K, 2,1 M -> 2,1 B. */
export function fmtCompact(n: number | undefined | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return "—";
  const abs = Math.abs(n);
  if (abs < 1000) return fmtNum(n);
  if (abs < 1_000_000) return `${compactFmt.format(n / 1000)} K`;
  if (abs < 1_000_000_000) return `${compactFmt.format(n / 1_000_000)} M`;
  return `${compactFmt.format(n / 1_000_000_000)} B`;
}
const secondsFmt = new Intl.NumberFormat("id-ID", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
/** Durasi: detik untuk >= 1 dtk (4,3 s), milidetik untuk di bawahnya (774 ms). */
export function fmtDuration(ms: number | undefined | null): string {
  if (ms === undefined || ms === null || Number.isNaN(ms)) return "—";
  const value = Math.round(ms);
  if (value < 1000) return `${fmtNum(value)} ms`;
  return `${secondsFmt.format(value / 1000)} s`;
}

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
      className={`rounded-xl border border-border bg-surface ${className}`}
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
      <div className={`px-4 py-4 ${bodyClassName}`}>{children}</div>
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

type Tone = "neutral" | "success" | "warning" | "danger" | "accent";

const BADGE_TONES: Record<Tone, string> = {
  neutral: "bg-surface-2 text-muted",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  accent: "bg-accent-soft text-accent",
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
      className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT_TONES[tone]}`}
    />
  );
}

export function Badge({
  tone = "neutral",
  children,
}: {
  tone?: Tone;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium ${BADGE_TONES[tone]}`}
    >
      {children}
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const s = (status || "").toLowerCase();
  let tone: Tone = "neutral";
  if (
    ["ready", "ok", "active", "operational", "success", "healthy"].includes(s)
  )
    tone = "success";
  else if (["limited", "revoked", "expired", "warning", "degraded"].includes(s))
    tone = "warning";
  else if (s.includes("error") || s.includes("fail") || s.includes("offline"))
    tone = "danger";
  return (
    <Badge tone={tone}>
      <StatusDot tone={tone} />
      {status || "—"}
    </Badge>
  );
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

export function ErrorBox({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry?: () => void;
}) {
  const err = error as ApiError | Error | undefined;
  const status = (err as ApiError)?.status;
  const msg = err?.message ?? "Terjadi kesalahan.";
  const isMissing = status === 404 && /admin|not found|disabled/i.test(msg);
  return (
    <div className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2.5 text-[13px]">
      <p className="font-medium text-danger">
        {status === 0
          ? "Tidak dapat terhubung ke server"
          : isMissing
            ? "Fitur ini belum didukung server"
            : `Gagal memuat data${status ? ` (HTTP ${status})` : ""}`}
      </p>
      <p className="mt-0.5 text-muted">{msg}</p>
      {onRetry && (
        <button onClick={onRetry} className={`${btnGhost} mt-2`}>
          Coba lagi
        </button>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  hint,
  action,
  className = "",
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`box-border rounded-lg border border-dashed border-border px-4 py-10 text-center ${className}`}
    >
      <p className="text-[13px] font-medium text-ink">{title}</p>
      {hint && (
        <p className="mx-auto mt-1 max-w-md text-[12px] text-muted">{hint}</p>
      )}
      {action && <div className="mt-3 flex justify-center">{action}</div>}
    </div>
  );
}

export function Spinner({ label = "Memuat…" }: { label?: string }) {
  return (
    <div
      className="flex items-center gap-2 py-6 text-[13px] text-muted"
      role="status"
    >
      <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-border border-t-accent" />
      {label}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dialog responsif
// ---------------------------------------------------------------------------

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Dialog responsif: modal di tengah untuk layar >= lg (laptop), bottom drawer
 * untuk layar lebih kecil. Satu markup, dua tampilan — dipilih lewat CSS
 * supaya tidak ada flicker saat resize.
 *
 * Aksesibilitas (Web Interface Guidelines): role dialog + aria-modal,
 * aria-labelledby ke judul, focus trap, Escape menutup, fokus dikembalikan ke
 * pemicu saat ditutup, backdrop berupa <button>, dan scroll di panel tidak
 * merambat ke halaman (overscroll-contain). Animasi dimatikan lewat
 * prefers-reduced-motion (lihat index.css).
 */
export function ResponsiveDialog({
  open,
  title,
  titleId,
  description,
  children,
  footer,
  onClose,
  size = "md",
  labelledBy,
}: {
  open: boolean;
  /** Judul teks; diabaikan bila `labelledBy` diisi. */
  title?: ReactNode;
  /** id heading judul (untuk aria-labelledby). Default dibuat otomatis. */
  titleId?: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  /** Lebar modal di layar besar. */
  size?: "sm" | "md" | "lg";
  /** id elemen lain yang menjadi label (mis. heading custom). */
  labelledBy?: string;
}) {
  const autoId = useId();
  const headingId = labelledBy ?? titleId ?? `dlg-${autoId}`;
  const panelRef = useRef<HTMLDivElement | null>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  // Posisi geser drawer saat drag (px). 0 = diam.
  const [dragY, setDragY] = useState(0);
  const dragRef = useRef<{ startY: number; active: boolean } | null>(null);
  // Tutup lewat drag harus membalikkan fokus juga; simpan onClose terbaru.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Geser-ke-bawah untuk menutup drawer. Hanya di < lg, dan hanya jika konten
  // yang di-scroll sudah di paling atas — supaya tidak bentrok dengan scroll.
  const dragCloseThreshold = 96;
  const onPointerDown = (e: React.PointerEvent) => {
    if (window.matchMedia("(min-width: 1024px)").matches) return;
    const target = e.target as HTMLElement;
    const scroller = target.closest<HTMLElement>("[data-dialog-scroll]");
    if (scroller && scroller.scrollTop > 0) return;
    dragRef.current = { startY: e.clientY, active: true };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d?.active) return;
    const dy = Math.max(0, e.clientY - d.startY);
    setDragY(dy);
  };
  const endDrag = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d?.active) return;
    d.active = false;
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    const dy = Math.max(0, e.clientY - d.startY);
    dragRef.current = null;
    if (dy > dragCloseThreshold) {
      setDragY(0);
      onCloseRef.current();
    } else {
      setDragY(0);
    }
  };

  // Simpan pemicu fokus, kunci scroll halaman, dan tangani Escape + Tab.
  useEffect(() => {
    if (!open) return;
    restoreRef.current = (document.activeElement as HTMLElement) ?? null;
    const { overflow, paddingRight } = document.body.style;
    const scrollbar = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = "hidden";
    if (scrollbar > 0) document.body.style.paddingRight = `${scrollbar}px`;

    // Fokus awal ke elemen yang ditandai data-autofocus, jika tidak ke panel.
    const panel = panelRef.current;
    const initial =
      panel?.querySelector<HTMLElement>("[data-autofocus]") ??
      panel?.querySelector<HTMLElement>(FOCUSABLE) ??
      panel;
    initial?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab" || !panel) return;
      const nodes = Array.from(
        panel.querySelectorAll<HTMLElement>(FOCUSABLE),
      ).filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      );
      if (nodes.length === 0) {
        e.preventDefault();
        panel.focus();
        return;
      }
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (
        e.shiftKey &&
        (document.activeElement === first || document.activeElement === panel)
      ) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      document.body.style.paddingRight = paddingRight;
      restoreRef.current?.focus?.();
    };
    // Hanya bergantung pada `open`: onClose dibaca lewat ref supaya re-render
    // induk (mis. saat mengetik) tidak mengulang effect yang memindahkan fokus.
  }, [open]);

  if (!open) return null;

  const maxW =
    size === "sm"
      ? "lg:max-w-sm"
      : size === "lg"
        ? "lg:max-w-3xl"
        : "lg:max-w-lg";

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center lg:items-center lg:p-6">
      <button
        type="button"
        aria-label="Tutup dialog"
        tabIndex={-1}
        onClick={onClose}
        className="svx-overlay absolute inset-0 cursor-default bg-black/50"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
        className={`svx-panel relative flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-border bg-surface shadow-xl outline-none lg:rounded-xl ${maxW}`}
        style={{
          paddingBottom: "env(safe-area-inset-bottom)",
          transform: dragY ? `translateY(${dragY}px)` : undefined,
          transition: dragRef.current?.active
            ? "none"
            : "transform 200ms cubic-bezier(0.16, 1, 0.3, 1)",
        }}
      >
        {/* Area geser (grabber + header): hanya aktif di drawer (< lg). */}
        <div
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="touch-pan-y select-none lg:touch-auto lg:select-auto"
        >
          <div
            aria-hidden="true"
            className="flex justify-center pt-2 pb-1 lg:hidden"
          >
            <span className="h-1 w-9 rounded-full bg-border-strong" />
          </div>

          <header className="flex items-start justify-between gap-3 px-4 pt-3 pb-3 lg:pt-4">
            <div className="min-w-0 text-left">
              {labelledBy ? null : (
                <h2
                  id={headingId}
                  className="text-balance text-[14px] font-semibold text-ink"
                >
                  {title}
                </h2>
              )}
              {description && (
                <p className="mt-1 text-[12.5px] text-muted">{description}</p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="-mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
              aria-label="Tutup"
            >
              <span aria-hidden="true" className="text-[15px] leading-none">
                ×
              </span>
            </button>
          </header>
        </div>

        {children != null && (
          <div
            data-dialog-scroll
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4"
          >
            {children}
          </div>
        )}

        {footer && (
          <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Hapus",
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <ResponsiveDialog
      open={open}
      title={title}
      description={description}
      onClose={onCancel}
      size="sm"
      footer={
        <>
          <button data-autofocus onClick={onCancel} className={btnGhost}>
            Batal
          </button>
          <button
            onClick={onConfirm}
            disabled={busy}
            className="inline-flex h-8 items-center justify-center rounded-lg bg-danger px-3 text-[13px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-danger focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
          >
            {busy ? "Memproses…" : confirmLabel}
          </button>
        </>
      }
    >
      {null}
    </ResponsiveDialog>
  );
}

// ---------------------------------------------------------------------------
// Skeleton
// ---------------------------------------------------------------------------

export function Skeleton({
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
      className={`block animate-pulse rounded bg-surface-2 ${className}`}
    />
  );
}

export function StatSkeleton() {
  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-3">
      <Skeleton className="h-3.5 w-20" />
      <Skeleton className="mt-2 h-6 w-24" />
      <Skeleton className="mt-2 h-3 w-28" />
    </div>
  );
}

export function KeyValueSkeleton({
  rows = 4,
  cols = 2,
}: {
  rows?: number;
  cols?: number;
}) {
  return (
    <dl
      className={`grid gap-x-4 gap-y-3 ${cols === 3 ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2"}`}
      role="status"
    >
      <span className="sr-only">Memuat…</span>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i}>
          <Skeleton className="h-3 w-20" />
          <Skeleton className="mt-1.5 h-4 w-24" />
        </div>
      ))}
    </dl>
  );
}

export function ChartSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-2.5" role="status">
      <span className="sr-only">Memuat…</span>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="h-3 w-32" />
          <Skeleton className="h-4 flex-1" />
          <Skeleton className="h-3 w-10" />
        </div>
      ))}
    </div>
  );
}

export function TableSkeleton({
  rows = 6,
  cols = 5,
}: {
  rows?: number;
  cols?: number;
}) {
  return (
    <div role="status">
      <span className="sr-only">Memuat…</span>
      <div className="flex gap-4 border-b border-border px-4 py-2.5">
        {Array.from({ length: cols }).map((_, i) => (
          <Skeleton key={i} className="h-3 flex-1" />
        ))}
      </div>
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="flex gap-4 border-t border-border px-4 py-3">
          {Array.from({ length: cols }).map((_, c) => (
            <Skeleton key={c} className="h-3 flex-1" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-2" role="status">
      <span className="sr-only">Memuat…</span>
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5"
        >
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className="h-3.5 w-1/3" />
            <Skeleton className="h-3 w-2/3" />
          </div>
          <Skeleton className="h-7 w-20 rounded-lg" />
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Gerak
// ---------------------------------------------------------------------------

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  );
}

const MOTION_MS = 500;

// Angka yang di-tween dari nilai lama ke nilai baru, jadi perubahan data tidak
// melompat tiba-tiba. fromZero dipakai berpasangan dengan GrowBar agar angka
// dan bar bergerak bersamaan saat pertama tampil.
export function AnimatedNumber({
  value,
  format = fmtNum,
  duration = MOTION_MS,
  fromZero = false,
}: {
  value: number | undefined | null;
  format?: (n: number) => string;
  duration?: number;
  fromZero?: boolean;
}) {
  const [display, setDisplay] = useState(
    fromZero && typeof value === "number" ? 0 : value,
  );
  const fromRef = useRef(fromZero && typeof value === "number" ? 0 : value);

  useEffect(() => {
    const from = fromRef.current;
    if (value === undefined || value === null || Number.isNaN(value)) {
      fromRef.current = value;
      setDisplay(value);
      return;
    }
    const start =
      from === undefined || from === null || Number.isNaN(from) ? value : from;
    if (start === value || prefersReducedMotion()) {
      fromRef.current = value;
      setDisplay(value);
      return;
    }
    let frame = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const current = start + (value - start) * eased;
      fromRef.current = current;
      setDisplay(current);
      if (p < 1) {
        frame = requestAnimationFrame(tick);
      } else {
        fromRef.current = value;
        setDisplay(value);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);

  if (display === undefined || display === null) return <span>—</span>;
  const shown = Number.isInteger(value) ? Math.round(display) : display;
  return <span className="tabular-nums">{format(shown)}</span>;
}

// Bar yang tumbuh dari 0 saat pertama muncul, lalu bertransisi halus ketika
// nilainya berubah.
export function GrowBar({
  percent,
  className = "bg-accent",
}: {
  percent: number;
  className?: string;
}) {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (prefersReducedMotion()) {
      setWidth(percent);
      return;
    }
    const frame = requestAnimationFrame(() => setWidth(percent));
    return () => cancelAnimationFrame(frame);
  }, [percent]);
  return (
    <div
      className={`h-full rounded-[3px] transition-[width] duration-500 ease-out ${className}`}
      style={{ width: `${width}%` }}
    />
  );
}

// ---------------------------------------------------------------------------
// Kontrol
// ---------------------------------------------------------------------------

export const inputCls =
  "w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[13px] text-ink placeholder:text-faint outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/15 disabled:opacity-50";

// Select toolbar: tinggi tetap, lebar mengikuti isi (tanpa w-full).
// `svx-select` (index.css) mengganti panah native dengan chevron SVG.
export const selectCls =
  "svx-select h-8 rounded-lg border border-border bg-surface pl-2 text-[13px] text-ink outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/15 disabled:opacity-50";

export const btnPrimary =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-accent px-3 text-[13px] font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg";

export const btnGhost =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-[13px] font-medium text-ink transition-colors hover:bg-surface-2 disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg";

// Tombol ikon persegi: varian btnGhost tanpa padding teks. Jangan menimpa
// px-2.5 dengan px-0 di kelas pemakai — urutan utility di CSS tidak menjamin
// px-0 menang, dan ikon bisa terhimpit sampai beberapa piksel.
export const btnIcon =
  "inline-flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-surface text-ink transition-colors hover:bg-surface-2 disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg";

export const btnDanger =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-danger/30 bg-surface px-2.5 text-[13px] font-medium text-danger transition-colors hover:bg-danger-soft disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-danger focus-visible:ring-offset-2 focus-visible:ring-offset-bg";
