import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { resolvePopoverRect, type PopoverRect } from "./popover";

/**
 * Floating panel anchored to an element, for detail-on-demand content inside
 * a table row (usage breakdown, small menus with custom markup). Positioning
 * reuses `resolvePopoverRect` from `./popover`, the same helper `select.tsx`
 * uses, so viewport clamping, top/bottom flipping and min/max width behave
 * exactly like the Select dropdown.
 *
 * The panel lives in a portal with `position: fixed`, so an ancestor with
 * `overflow: hidden` (table card, dialog) can never clip it. It tracks the
 * anchor on `scroll` (capture, so horizontal table scrolling counts) and on
 * `resize`, and hides itself while the anchor is scrolled off screen.
 */
export default function PopoverPanel({
  open,
  anchor,
  label,
  onClose,
  children,
}: {
  open: boolean;
  anchor: HTMLElement | null;
  /** Accessible name for the `role="dialog"` panel. */
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState<PopoverRect | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Measure the anchor and follow it while the page scrolls. All `window`
  // access stays in the effect so a DOM-less render (SSR, tests without jsdom)
  // never touches it.
  useLayoutEffect(() => {
    if (!open || !anchor) {
      setRect(null);
      return;
    }
    const update = () => {
      setRect(
        resolvePopoverRect(
          anchor.getBoundingClientRect(),
          { width: window.innerWidth, height: window.innerHeight },
          { align: "start" },
        ),
      );
    };
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [open, anchor]);

  // Focus the panel when it opens so Escape and Tab land inside it, and give
  // focus back to the trigger on unmount/close only when focus was inside.
  useEffect(() => {
    if (!open || !anchor) return;
    const frame = requestAnimationFrame(() => panelRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, anchor]);

  // Escape closes and returns focus to the trigger; an outside pointerdown
  // closes without stealing focus from wherever the user actually clicked.
  useEffect(() => {
    if (!open || !anchor) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onCloseRef.current();
      anchor.focus();
    };
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (anchor.contains(target)) return;
      onCloseRef.current();
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open, anchor]);

  if (!open || !anchor || !rect || !rect.visible) return null;

  const style: CSSProperties = {
    left: rect.left,
    width: rect.width,
    maxHeight: rect.maxHeight,
    ...(rect.placement === "top"
      ? { bottom: rect.bottom }
      : { top: rect.top }),
  };

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      data-slot="popover-panel"
      data-side={rect.placement}
      className="animate-select-in fixed isolate z-50 overflow-x-hidden overflow-y-auto rounded-lg border border-border bg-surface p-3 text-[12px] text-ink shadow-lg ring-1 ring-black/5 outline-none motion-reduce:animate-none"
      style={style}
    >
      {children}
    </div>,
    document.body,
  );
}
