import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type SelectHTMLAttributes,
} from "react";
import { ChevronDown, Check } from "lucide-react";
import cn from "@/lib/cn";

type Option = {
  value: string;
  label: string;
  disabled?: boolean;
};

// Ambil elemen <option> dari children agar API-nya tetap kompatibel dengan
// pemakaian lama (<Select><option value="…">…</option></Select>).
function getOptions(children: React.ReactNode): Option[] {
  const out: Option[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child) || child.type !== "option") return;
    const el = child as React.ReactElement<{
      value?: string;
      disabled?: boolean;
      children?: React.ReactNode;
    }>;
    out.push({
      value: el.props.value ?? "",
      label: String(el.props.children ?? ""),
      disabled: el.props.disabled,
    });
  });
  return out;
}

/**
 * Select kustom dengan dropdown yang dapat di-style penuh.
 * Diganti native <select> karena dropdown bawaan browser/OS tidak bisa
 * di-ubah warnanya atau radius-nya lewat CSS.
 *
 * API kompatibel dengan pemakaian sebelumnya: value, onChange(value),
 * aria-label, disabled, dan <option> sebagai children.
 * size: "xs" (h-5), "sm" (h-6), "md" (h-7 default).
 */
export function Select({
  size = "md",
  className = "",
  children,
  value,
  onChange,
  disabled,
  ...props
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, "size" | "onChange"> & {
  size?: "xs" | "sm" | "md";
  onChange?: (value: string) => void;
}) {
  const options = useMemo(() => getOptions(children), [children]);
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listboxRef = useRef<HTMLUListElement>(null);

  const selectedIndex = options.findIndex((o) => o.value === value);

  // Saat terbuka, sorot opsi yang sedang dipilih.
  useEffect(() => {
    if (!open) return;
    setHighlighted(selectedIndex >= 0 ? selectedIndex : 0);
  }, [open, selectedIndex]);

  // Layarkan opsi yang tersorot ke dalam layar.
  useEffect(() => {
    if (!open) return;
    const listbox = listboxRef.current;
    const item = listbox?.querySelector<HTMLElement>(
      `[data-index="${highlighted}"]`,
    );
    item?.scrollIntoView({ block: "nearest" });
  }, [open, highlighted]);

  // Klik di luar menutup dropdown.
  useEffect(() => {
    if (!open) return;
    const onMousedown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (triggerRef.current && !triggerRef.current.contains(target)) {
        if (listboxRef.current && !listboxRef.current.contains(target)) {
          setOpen(false);
        }
      }
    };
    document.addEventListener("mousedown", onMousedown);
    return () => document.removeEventListener("mousedown", onMousedown);
  }, [open]);

  const toggle = useCallback(() => setOpen((prev) => !prev), []);

  const selectOption = useCallback(
    (val: string) => {
      onChange?.(val);
      setOpen(false);
      triggerRef.current?.focus();
    },
    [onChange],
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (disabled) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (!open) {
          setOpen(true);
          return;
        }
        setHighlighted((h) => Math.min(h + 1, options.length - 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (!open) {
          setOpen(true);
          return;
        }
        setHighlighted((h) => Math.max(h - 1, 0));
      } else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (open && highlighted >= 0) selectOption(options[highlighted].value);
        else setOpen(true);
      } else if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        if (open) setHighlighted(0);
      } else if (e.key === "End") {
        e.preventDefault();
        if (open) setHighlighted(options.length - 1);
      }
    },
    [disabled, open, highlighted, options.length, selectOption],
  );

  const baseClasses =
    "cursor-pointer appearance-none bg-surface-2 border border-border pl-2 pr-10 text-ink transition-colors focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-default disabled:opacity-50 disabled:hover:border-border hover:border-border-strong";

  const triggerClasses = cn(
    baseClasses,
    "flex items-center justify-between min-w-0",
    size === "xs"
      ? "h-5 rounded-sm text-[10px] pl-1.5 pr-8"
      : size === "sm"
        ? "h-6 rounded-sm text-[11px] pl-2 pr-8"
        : "h-7 rounded-md text-[12px]",
    className,
  );

  const listboxClasses = cn(
    "absolute z-50 mt-1 w-full max-w-xs max-h-48 overflow-y-auto rounded-lg border border-border bg-surface shadow-lg ring-1 ring-black/5",
    size === "xs" ? "text-[10px]" : size === "sm" ? "text-[11px]" : "text-[12px]",
  );

  const optionClasses = (
    isSelected: boolean,
    isDisabled: boolean,
  ) =>
    cn(
      "relative select-none cursor-pointer py-1.5 px-3 text-ink",
      "hover:bg-surface-2 hover:text-ink",
      isSelected && "bg-accent text-white font-medium",
      isDisabled && "text-faint cursor-not-allowed",
      "focus:outline-none",
    );

  const selectedLabel = options[selectedIndex]?.label ?? value ?? "";

  return (
    <div className="relative w-full">
      <button
        ref={triggerRef}
        type="button"
        aria-label={props["aria-label"]}
        aria-expanded={open}
        aria-controls={open ? "select-listbox" : undefined}
        disabled={disabled}
        onClick={toggle}
        onKeyDown={onKeyDown}
        className={triggerClasses}
      >
        <span className="truncate">{selectedLabel}</span>
        <ChevronDown
          size={14}
          strokeWidth={2}
          className={cn("shrink-0 text-muted transition-transform duration-200", {
            "rotate-180": open,
          })}
        />
      </button>

      {open && options.length > 0 && (
        <ul
          ref={listboxRef}
          id="select-listbox"
          role="listbox"
          aria-label={props["aria-label"]}
          className={listboxClasses}
        >
          {options.map((opt, index) => {
            const isSelected = opt.value === value;
            const isDisabled = opt.disabled ?? false;
            const isHighlighted = highlighted === index && !isDisabled;
            return (
              <li
                key={opt.value}
                role="option"
                data-index={index}
                aria-selected={isSelected}
                aria-disabled={isDisabled || undefined}
                id={`select-option-${index}`}
                className={cn(
                  optionClasses(isSelected, isDisabled),
                  isHighlighted && "bg-surface-2",
                )}
                onMouseMove={() => {
                  if (!isDisabled) setHighlighted(index);
                }}
                onMouseLeave={() => setHighlighted(selectedIndex)}
                onClick={() => {
                  if (!isDisabled) selectOption(opt.value);
                }}
              >
                {opt.label}
                {isSelected && (
                  <Check
                    size={14}
                    strokeWidth={2}
                    className="absolute right-3 text-white"
                    aria-hidden="true"
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
