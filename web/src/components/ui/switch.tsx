import { useId } from "react";
import cn from "@/lib/cn";

/**
 * Switch on/off bergaya tema (role="switch").
 *
 * Knob putih bergeser di track abu netral; saat aktif track memakai aksen.
 * `disabled` memudarkan seluruh kontrol tetapi label tetap terbaca, dan
 * `hint` menjelaskan kenapa kontrol tidak bisa dipakai.
 */
export default function Switch({
  checked,
  onChange,
  label,
  hint,
  disabled = false,
  className = "",
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;

  return (
    <div className={cn("flex items-start justify-between gap-4", className)}>
      <div className="min-w-0">
        <label
          htmlFor={id}
          className={cn(
            "text-[13px] font-medium",
            disabled ? "text-muted" : "cursor-pointer text-ink",
          )}
        >
          {label}
        </label>
        {hint && (
          <p id={hintId} className="mt-0.5 text-[12px] leading-5 text-muted text-pretty">
            {hint}
          </p>
        )}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        aria-describedby={hintId}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg focus-visible:outline-none disabled:cursor-default disabled:opacity-40",
          checked
            ? "border-accent bg-accent"
            : "border-border-strong bg-surface-2",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform",
            checked ? "translate-x-[18px]" : "translate-x-[3px]",
          )}
        />
      </button>
    </div>
  );
}
