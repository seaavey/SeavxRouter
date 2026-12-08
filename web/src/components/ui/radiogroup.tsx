import { useId, type ReactNode } from "react";
import cn from "@/lib/cn";
import { FieldMessage } from "./inputs";
import { RequiredMark } from "./label";

// Card-style radio choices (the "API type" pattern from add-provider),
// extracted from ./inputs: RadioGroup is its own control, not part of
// the text-input bundle. Import via the ui barrel:
//   import { RadioGroup } from "@/components/ui";

// ---------------------------------------------------------------------------
// RadioGroup — pilihan berbentuk kartu (pola "API type" di add-provider).
// <fieldset>/<legend> memberi pengelompokan native untuk pembaca layar;
// label + radio berbagi satu target sentuh, dan ring fokus tampil lewat
// has-[:focus-visible] pada kartu.
// ---------------------------------------------------------------------------

interface RadioOption<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

export default function RadioGroup<T extends string>({
  label,
  value,
  onChange,
  options,
  name,
  disabled = false,
  required = false,
  hint,
  error,
  columns,
  className = "",
  gridClassName = "",
}: {
  label: ReactNode;
  value: T;
  onChange: (value: T) => void;
  options: readonly RadioOption<T>[];
  name?: string;
  disabled?: boolean;
  required?: boolean;
  hint?: ReactNode;
  error?: ReactNode;
  /** Default: 2 kolom untuk maksimal 2 opsi, selain itu 1 kolom menumpuk. */
  columns?: 1 | 2;
  className?: string;
  gridClassName?: string;
}) {
  const generatedId = useId();
  const groupName = name ?? generatedId;
  const cols = columns ?? (options.length <= 2 ? 2 : 1);
  return (
    <div className={cn("min-w-0", className)}>
      <fieldset
        disabled={disabled}
        aria-describedby={
          error ? `${generatedId}-err` : hint ? `${generatedId}-hint` : undefined
        }
      >
        <legend className="mb-1.5 text-[12px] font-medium text-ink">
          {label}
          {required && <RequiredMark />}
        </legend>
        <div
          className={cn(
            "grid gap-2",
            cols === 2 && "grid-cols-2",
            gridClassName,
          )}
        >
          {options.map((opt) => {
            const active = value === opt.value;
            const optDisabled = disabled || !!opt.disabled;
            return (
              <label
                key={opt.value}
                className={cn(
                  "flex min-w-0 items-center gap-2 rounded-lg border px-3 py-2 text-[13px] transition-colors touch-manipulation motion-reduce:transition-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-bg",
                  optDisabled
                    ? "cursor-not-allowed opacity-50"
                    : "cursor-pointer",
                  active
                    ? "border-accent bg-accent-soft text-ink"
                    : "border-border bg-surface text-muted hover:border-border-strong hover:text-ink",
                )}
              >
                <input
                  type="radio"
                  name={groupName}
                  value={opt.value}
                  checked={active}
                  disabled={optDisabled}
                  onChange={() => onChange(opt.value)}
                  className="h-3.5 w-3.5 shrink-0 accent-[var(--color-accent)]"
                />
                <span className="min-w-0 truncate">{opt.label}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <FieldMessage
        error={error}
        hint={hint}
        errorId={`${generatedId}-err`}
        hintId={`${generatedId}-hint`}
      />
    </div>
  );
}
