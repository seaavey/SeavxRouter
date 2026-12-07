import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { btnGhost } from "./classes";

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
 * merambat ke halaman (overscroll-contain). Animasi masuknya utility
 * animate-* dari @theme, dimatikan lewat motion-reduce:animate-none.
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
        className="animate-overlay-in motion-reduce:animate-none absolute inset-0 cursor-default bg-black/50"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
        className={`animate-drawer-in motion-reduce:animate-none lg:animate-modal-in relative flex max-h-[90dvh] w-full origin-bottom flex-col overflow-hidden rounded-t-2xl border border-border bg-surface shadow-xl outline-none lg:origin-center lg:rounded-xl ${maxW}`}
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
