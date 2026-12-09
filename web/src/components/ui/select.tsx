import * as React from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import cn from "@/lib/cn";
import { resolvePopoverRect, type PopoverRect } from "./popover";

/**
 * Select composable ala shadcn — ditulis ulang tanpa Base UI / Radix.
 *
 *   <Select value={v} onValueChange={setV}>
 *     <SelectTrigger aria-label="Filter provider">
 *       <SelectValue />
 *     </SelectTrigger>
 *     <SelectContent>
 *       <SelectItem value="all">Semua provider</SelectItem>
 *     </SelectContent>
 *   </Select>
 *
 * Daftar item dibaca langsung dari children `<Select>` (lewat `<SelectContent>`),
 * jadi trigger tetap menampilkan label item terpilih tanpa registry/effect —
 * tidak ada state yang bisa memicu render loop.
 *
 * Kenapa popup diportal ke <body> dengan `position: fixed`: setiap induk
 * ber-`overflow: hidden` (kartu tabel, dialog) memotong/menutupi dropdown
 * kalau dirender inline — panel terlihat pucat dan tertimpa konten lain.
 */

type ItemMeta = {
  value: string;
  label: ReactNode;
  /** Teks polos untuk pencarian ketik-cepat dan fallback label. */
  text: string;
  disabled?: boolean;
};

type SelectContextValue = {
  value: string | null;
  setValue: (value: string) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
  items: ItemMeta[];
  selectedLabel: ReactNode;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  listboxRef: React.RefObject<HTMLDivElement | null>;
  listId: string;
  activeIndex: number;
  /** Nilai terkini tanpa menunggu re-render (untuk burst keydown). */
  activeIndexRef: React.RefObject<number>;
  setActiveIndex: (index: number) => void;
  label?: string;
};

const SelectContext = createContext<SelectContextValue | null>(null);

function useSelectContext(component: string): SelectContextValue {
  const ctx = useContext(SelectContext);
  if (!ctx) {
    throw new Error(`<${component}> harus dipakai di dalam <Select>.`);
  }
  return ctx;
}

// ---------------------------------------------------------------------------
// Root
// ---------------------------------------------------------------------------

export function Select({
  value,
  defaultValue,
  onValueChange,
  disabled = false,
  children,
  "aria-label": ariaLabel,
}: {
  /** Nilai terkontrol; `undefined` berarti uncontrolled. */
  value?: string | null;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  disabled?: boolean;
  "aria-label"?: string;
  children: ReactNode;
}) {
  const [internalValue, setInternalValue] = useState<string | null>(
    defaultValue ?? null,
  );
  const isControlled = value !== undefined;
  const current = isControlled ? (value ?? null) : internalValue;

  const [open, setOpenState] = useState(false);
  const [activeIndexState, setActiveIndexState] = useState(0);
  // Sumber kebenaran untuk sorotan: beberapa tombol panah dalam satu burst
  // event harus langsung terlihat oleh handler berikutnya (bukan menunggu
  // re-render), jadi nilai aktif juga disimpan di ref.
  const activeIndexRef = useRef(0);
  const setActiveIndex = useCallback((index: number) => {
    activeIndexRef.current = index;
    setActiveIndexState(index);
  }, []);
  const activeIndex = activeIndexState;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  // Item dibaca langsung dari elemen <SelectItem> di dalam children (termasuk
  // lewat <SelectContent> dan <SelectGroup>). Tidak ada registry/effect, jadi
  // tidak ada render loop, dan item yang hilang otomatis ikut hilang.
  const items = useMemo(() => collectItems(children), [children]);

  const setValue = useCallback(
    (next: string) => {
      if (!isControlled) setInternalValue(next);
      onValueChange?.(next);
    },
    [isControlled, onValueChange],
  );

  const setOpen = useCallback(
    (next: boolean) => {
      // Saat dibuka, sorot item terpilih. Dilakukan di sini (bukan di effect
      // trigger) supaya re-render induk — mis. live-tail Logs — tidak mereset
      // sorotan selagi panel terbuka.
      if (next) {
        const index = items.findIndex((it) => it.value === current);
        activeIndexRef.current = index >= 0 ? index : 0;
        setActiveIndexState(activeIndexRef.current);
      }
      setOpenState(next);
      // Fokus dipindah oleh effect di SelectContent (yang membatalkan frame-nya
      // saat unmount). Menjadwalkan frame di sini juga berarti callback-nya
      // bisa jalan setelah tes unmount dan jsdom dibuang — sumber error
      // "window is not defined" yang intermiten.
    },
    [items, current],
  );

  // Tutup saat nilai berubah dari luar, dan saat root di-disable.
  useEffect(() => {
    if (disabled) setOpenState(false);
  }, [disabled]);

  const selectedIndex = items.findIndex((it) => it.value === current);
  const selected = selectedIndex >= 0 ? items[selectedIndex] : undefined;
  const selectedLabel = selected?.label;

  const context = useMemo<SelectContextValue>(
    () => ({
      value: current,
      setValue,
      open: open && !disabled,
      setOpen,
      items,
      selectedLabel,
      triggerRef,
      listboxRef,
      listId,
      activeIndex,
      activeIndexRef,
      setActiveIndex,
      label: ariaLabel,
    }),
    [
      current,
      setValue,
      open,
      disabled,
      setOpen,
      items,
      selectedLabel,
      listId,
      activeIndex,
      activeIndexRef,
      ariaLabel,
    ],
  );

  return (
    <SelectContext.Provider value={context}>
      <div className="relative" data-disabled={disabled || undefined}>
        {children}
      </div>
    </SelectContext.Provider>
  );
}

// ---------------------------------------------------------------------------
// Trigger + value
// ---------------------------------------------------------------------------

export function SelectTrigger({
  className,
  size = "default",
  children,
  "aria-label": ariaLabel,
  disabled,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  size?: "xs" | "sm" | "default";
}) {
  const ctx = useSelectContext("SelectTrigger");
  const hasValueSlot = hasChildOfType(children, SelectValue);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (ctx.open) return;
    if (
      event.key === "ArrowDown" ||
      event.key === "ArrowUp" ||
      event.key === "Enter" ||
      event.key === " "
    ) {
      event.preventDefault();
      ctx.setOpen(true);
    }
  };

  return (
    <button
      ref={ctx.triggerRef}
      type="button"
      role="combobox"
      id={props.id}
      aria-label={ariaLabel ?? ctx.label}
      aria-haspopup="listbox"
      aria-expanded={ctx.open}
      aria-controls={ctx.open ? ctx.listId : undefined}
      aria-disabled={disabled || undefined}
      data-slot="select-trigger"
      data-size={size}
      disabled={disabled}
      onClick={() => ctx.setOpen(!ctx.open)}
      onKeyDown={onKeyDown}
      className={cn(
        "flex w-fit min-w-0 items-center justify-between gap-1.5 rounded-md border border-border bg-surface-2 px-2.5 text-ink transition-colors outline-none select-none",
        "hover:border-border-strong focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent",
        "disabled:cursor-default disabled:opacity-50 disabled:hover:border-border",
        size === "xs" && "h-5 rounded-sm px-1.5 text-[10px]",
        size === "sm" && "h-6 rounded-sm px-2 text-[11px]",
        size === "default" && "h-7 text-[12px]",
        className,
      )}
      {...props}
    >
      {children}
      {!hasValueSlot && <SelectValue />}
      <ChevronDownIcon
        aria-hidden="true"
        className={cn(
          "pointer-events-none size-3.5 shrink-0 text-muted transition-transform duration-200",
          ctx.open && "rotate-180",
        )}
      />
    </button>
  );
}

export function SelectValue({
  className,
  placeholder,
  ...props
}: { className?: string; placeholder?: ReactNode } & Omit<
  React.HTMLAttributes<HTMLSpanElement>,
  "children"
>) {
  const ctx = useSelectContext("SelectValue");
  const empty = ctx.value === null || ctx.value === "";
  return (
    <span
      data-slot="select-value"
      className={cn(
        "flex min-w-0 flex-1 items-center gap-1.5 truncate text-left",
        empty && "text-muted",
        className,
      )}
      {...props}
    >
      {empty ? (placeholder ?? "Pilih…") : ctx.selectedLabel}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------

const PANEL_GAP = 4;
const PANEL_MAX_HEIGHT = 288;

export function SelectContent({
  className,
  children,
  side = "bottom",
  sideOffset = PANEL_GAP,
  align = "start",
  alignOffset = 0,
  alignItemWithTrigger: _alignItemWithTrigger = false,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  side?: "bottom" | "top";
  sideOffset?: number;
  align?: "start" | "center" | "end";
  alignOffset?: number;
  /** Diterima demi kompatibilitas API shadcn; posisi diatur sendiri. */
  alignItemWithTrigger?: boolean;
}) {
  const ctx = useSelectContext("SelectContent");
  const [anchor, setAnchor] = useState<PopoverRect | null>(null);
  const { open, triggerRef, listboxRef, listId, items, setValue, setOpen } = ctx;

  // Ukur pemicu lalu ikuti saat halaman digulir/di-zoom/di-resize. Semua
  // akses `window` ada di sini (effect), tidak saat render, supaya SSR/tes
  // tanpa DOM tidak ikut gagal.
  useLayoutEffect(() => {
    if (!open) {
      setAnchor(null);
      return;
    }
    const update = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      setAnchor(
        resolvePopoverRect(
          trigger.getBoundingClientRect(),
          { width: window.innerWidth, height: window.innerHeight },
          { align, alignOffset },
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
  }, [open, triggerRef, align, alignOffset]);

  // Fokus panel saat dibuka (klik maupun keyboard), kembalikan ke pemicu saat
  // ditutup. Ini yang membuat panah/Enter/Escape bekerja tanpa mousetrap.
  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => listboxRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open, listboxRef]);

  // Klik di luar menutup panel.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (listboxRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open, setOpen, triggerRef, listboxRef]);

  const closeAndFocusTrigger = useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus();
  }, [setOpen, triggerRef]);

  const move = (delta: number) => {
    if (items.length === 0) return;
    const next = Math.min(
      Math.max(ctx.activeIndexRef.current + delta, 0),
      items.length - 1,
    );
    ctx.setActiveIndex(next);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        move(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        move(-1);
        break;
      case "Home":
        event.preventDefault();
        ctx.setActiveIndex(0);
        break;
      case "End":
        event.preventDefault();
        ctx.setActiveIndex(items.length - 1);
        break;
      case "Enter":
      case " ": {
        event.preventDefault();
        const item = items[ctx.activeIndexRef.current];
        if (item && !item.disabled) {
          setValue(item.value);
          closeAndFocusTrigger();
        }
        break;
      }
      case "Escape":
        event.preventDefault();
        closeAndFocusTrigger();
        break;
      case "Tab":
        setOpen(false);
        break;
      default: {
        // Ketik-cepat: lompat ke item pertama yang diawali huruf tersebut.
        if (event.key.length !== 1 || event.metaKey || event.ctrlKey) break;
        const char = event.key.toLowerCase();
        const from = ctx.activeIndexRef.current + 1;
        const ordered = [...items.slice(from), ...items.slice(0, from)];
        const hit = ordered.find((it) => it.text.toLowerCase().startsWith(char));
        if (hit) {
          const index = items.indexOf(hit);
          if (index >= 0) ctx.setActiveIndex(index);
        }
        break;
      }
    }
  };

  // Sorot item aktif di dalam panel yang bisa di-scroll.
  useEffect(() => {
    if (!open) return;
    listboxRef.current
      ?.querySelector<HTMLElement>(`[data-index="${ctx.activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [open, ctx.activeIndex, listboxRef]);

  if (!open || !anchor?.visible) return null;

  // `side` hanya override manual; default-nya hasil pengukuran (flip ke atas
  // bila ruang bawah kurang). Semua posisi sudah di-clamp oleh
  // resolvePopoverRect, jadi render tidak perlu menyentuh `window`.
  const placement = side === "top" ? "top" : anchor.placement;

  const style: CSSProperties = {
    left: anchor.left,
    width: anchor.width,
    maxHeight: Math.max(96, Math.min(PANEL_MAX_HEIGHT, anchor.maxHeight)),
    ...(placement === "top"
      ? { bottom: anchor.bottom + (sideOffset - PANEL_GAP) }
      : { top: anchor.top + (sideOffset - PANEL_GAP) }),
  };

  return createPortal(
    <div
      ref={listboxRef}
      id={listId}
      role="listbox"
      tabIndex={-1}
      aria-label={ctx.label}
      aria-activedescendant={
        items[ctx.activeIndex]
          ? optionId(listId, items[ctx.activeIndex].value)
          : undefined
      }
      data-slot="select-content"
      data-side={placement}
      className={cn(
        "animate-select-in fixed isolate z-50 overflow-x-hidden overflow-y-auto rounded-lg border border-border bg-surface p-1 text-[12px] text-ink shadow-lg ring-1 ring-black/5 outline-none",
        "motion-reduce:animate-none",
        className,
      )}
      style={style}
      onKeyDown={onKeyDown}
      {...props}
    >
      {children}
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------------------
// Items dan pengelompokannya
// ---------------------------------------------------------------------------

function optionId(listId: string, value: string) {
  return `${listId}-opt-${value.replace(/[^\w-]/g, "_")}`;
}

export function SelectItem({
  value,
  textValue,
  disabled = false,
  className,
  children,
  ...props
}: Omit<React.HTMLAttributes<HTMLDivElement>, "value"> & {
  value: string;
  /** Teks untuk ketik-cepat bila children bukan string. */
  textValue?: string;
  disabled?: boolean;
}) {
  const ctx = useSelectContext("SelectItem");

  const index = ctx.items.findIndex((it) => it.value === value);
  const isSelected = ctx.value === value;
  const isActive = index === ctx.activeIndex && !disabled;

  return (
    <div
      role="option"
      data-slot="select-item"
      data-index={index}
      id={optionId(ctx.listId, value)}
      aria-selected={isSelected}
      aria-disabled={disabled || undefined}
      className={cn(
        "relative flex w-full cursor-default items-center gap-1.5 rounded-md py-1 pr-8 pl-1.5 text-left outline-none select-none",
        "hover:bg-surface-2",
        isActive && "bg-surface-2 text-ink",
        disabled && "pointer-events-none opacity-50",
        isSelected && "font-medium",
        className,
      )}
      onMouseDown={(event) => {
        // Jangan lepas fokus panel sebelum klik tercatat.
        event.preventDefault();
      }}
      onMouseMove={() => {
        if (!disabled && index !== ctx.activeIndex) ctx.setActiveIndex(index);
      }}
      onClick={() => {
        if (disabled) return;
        ctx.setValue(value);
        ctx.setOpen(false);
        ctx.triggerRef.current?.focus();
      }}
      {...props}
    >
      <span className="flex flex-1 shrink-0 items-center gap-2 whitespace-nowrap">
        {children}
      </span>
      {isSelected && (
        <span className="pointer-events-none absolute right-2 flex size-4 items-center justify-center">
          <CheckIcon aria-hidden="true" className="size-3.5" />
        </span>
      )}
    </div>
  );
}

export function SelectGroup({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      role="group"
      data-slot="select-group"
      className={cn("py-0.5", className)}
      {...props}
    >
      {children}
    </div>
  );
}

export function SelectLabel({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      role="presentation"
      data-slot="select-label"
      className={cn("px-1.5 py-1 text-[11px] text-muted", className)}
      {...props}
    >
      {children}
    </div>
  );
}

export function SelectSeparator({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      role="separator"
      data-slot="select-separator"
      className={cn("pointer-events-none -mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  );
}

/**
 * Panah scroll ala shadcn. Panel memakai overflow native, jadi tombol ini
 * hanya menandai bahwa masih ada item di atas/bawah dan bisa diklik.
 */
export function SelectScrollUpButton({
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <div role="presentation" className="sticky top-0 z-10 -mx-1 -mt-1 bg-surface">
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        data-slot="select-scroll-up-button"
        className={cn(
          "flex w-full cursor-default items-center justify-center py-1 text-muted hover:text-ink",
          className,
        )}
        onClick={(event) => {
          const list = event.currentTarget.closest<HTMLElement>("[role=listbox]");
          list?.scrollBy({ top: -48 });
        }}
        {...props}
      >
        <ChevronUpIcon aria-hidden="true" className="size-3.5" />
      </button>
    </div>
  );
}

export function SelectScrollDownButton({
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <div
      role="presentation"
      className="sticky bottom-0 z-10 -mx-1 -mb-1 bg-surface"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        data-slot="select-scroll-down-button"
        className={cn(
          "flex w-full cursor-default items-center justify-center py-1 text-muted hover:text-ink",
          className,
        )}
        onClick={(event) => {
          const list = event.currentTarget.closest<HTMLElement>("[role=listbox]");
          list?.scrollBy({ top: 48 });
        }}
        {...props}
      >
        <ChevronDownIcon aria-hidden="true" className="size-3.5" />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------

/**
 * Kumpulkan metadata item dengan menelusuri children Select: SelectContent,
 * SelectGroup, dan wrapper transparan (fragment) ikut dilewati. Karena hanya
 * elemen SelectItem yang dibaca, urutan item selalu sama dengan urutan render.
 */
function collectItems(children: ReactNode): ItemMeta[] {
  const out: ItemMeta[] = [];

  const walk = (nodes: ReactNode) => {
    // Array bisa bersarang (mis. `{items.map(...)}` di dalam SelectContent),
    // jadi ratakan lewat rekursi, bukan hanya level teratas.
    if (Array.isArray(nodes)) {
      for (const node of nodes) walk(node);
      return;
    }
    if (!isElement(nodes)) return;

    const element = nodes as {
      type: unknown;
      props?: Record<string, unknown> & { children?: ReactNode };
    };
    const props = element.props ?? {};

    if (element.type === SelectItem) {
      const value = String(props.value ?? "");
      const label = props.children as ReactNode;
      out.push({
        value,
        label,
        text: (props.textValue as string | undefined) ?? flattenText(label),
        disabled: Boolean(props.disabled),
      });
      return;
    }

    // `children` bisa `undefined` (mis. `<SelectValue />`); lewati saja.
    if (props.children !== undefined && props.children !== null) {
      walk(props.children);
    }
  };

  walk(children);
  return out;
}

/**
 * Pemeriksaan elemen React untuk walker di atas. Kunci `type`/`props` cukup
 * untuk membedakan elemen dari string/angka; array sudah ditangani terpisah
 * sebelum sampai ke sini.
 */
function isElement(node: ReactNode): boolean {
  return (
    !!node &&
    typeof node === "object" &&
    "$$typeof" in node &&
    "type" in node &&
    "props" in node
  );
}

/** Apakah `children` memuat elemen bertipe `type` (untuk SelectValue opsional). */
function hasChildOfType(children: ReactNode, type: unknown): boolean {
  let found = false;
  const walk = (nodes: ReactNode) => {
    if (found) return;
    if (Array.isArray(nodes)) {
      for (const node of nodes) walk(node);
      return;
    }
    const node = nodes;
    if (!isElement(node)) return;
    const element = node as { type: unknown; props?: { children?: ReactNode } };
    if (element.type === type) {
      found = true;
      return;
    }
    if (element.props?.children !== undefined && element.props?.children !== null) {
      walk(element.props.children);
    }
  };
  walk(children);
  return found;
}

/** Ratakan ReactNode menjadi teks polos (untuk ketik-cepat). */
function flattenText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(flattenText).join("");
  if (node && typeof node === "object" && "props" in node) {
    return flattenText(
      (node as { props?: { children?: ReactNode } }).props?.children,
    );
  }
  return "";
}
