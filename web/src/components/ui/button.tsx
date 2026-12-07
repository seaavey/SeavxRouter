import type { ButtonHTMLAttributes } from "react";
import cn from "@/lib/cn";

export type ButtonVariant =
  | "primary"
  | "ghost"
  | "danger"
  | "dangerSolid"
  | "icon";

export type ButtonSize = "sm" | "md" | "lg";

// Variant class strings live here at their single use site instead of
// as extracted consts in ./classes (single-use strings stay inlined).
const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-accent px-3 text-[13px] font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg",
  ghost:
    "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-[13px] font-medium text-ink transition-colors hover:bg-surface-2 disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg",
  danger:
    "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-danger/30 bg-surface px-2.5 text-[13px] font-medium text-danger transition-colors hover:bg-danger-soft disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-danger focus-visible:ring-offset-2 focus-visible:ring-offset-bg",
  // Solid danger fill for destructive confirm actions, not the outline.
  dangerSolid:
    "inline-flex h-8 items-center justify-center rounded-lg bg-danger px-3 text-[13px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-danger focus-visible:ring-offset-2 focus-visible:ring-offset-bg",
  // Square icon button: ghost without text padding; box size by `size`.
  icon:
    "inline-flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-surface text-ink transition-colors hover:bg-surface-2 disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg",
};

// Sizing overrides applied over the variant through cn() (tailwind-merge
// resolves conflicts): "md" keeps the variants' built-in h-8/px-3/text.
// Icon buttons are square, so their size drives the box instead.
const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: "h-7 rounded-md px-2 text-[12px]",
  md: "",
  lg: "h-9 rounded-xl px-4 text-sm",
};

const ICON_SIZES: Record<ButtonSize, string> = {
  sm: "h-6 w-6 rounded-md",
  md: "",
  lg: "h-9 w-9",
};

/**
 * Themed button. `type` defaults to "button" so a Button inside a form
 * never submits implicitly — pass type="submit" (and form=...) for the
 * real submit action. `size`: "md" (default) is h-8 text-[13px]; "sm"
 * is the compact h-7 text-[12px] for table rows and dense strips; "lg"
 * is h-9 text-sm. For the icon variant, size picks the square box
 * instead: "sm" h-6 w-6, "md" h-7 w-7, "lg" h-9 w-9. Extra classes merge
 * through cn(), so caller overrides (e.g. "px-0", "ml-auto") win
 * conflicts over variant/size.
 */
export default function Button({
  variant = "primary",
  size = "md",
  className,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  return (
    <button
      type={type}
      className={cn(
        BUTTON_VARIANTS[variant],
        variant === "icon" ? ICON_SIZES[size] : BUTTON_SIZES[size],
        className,
      )}
      {...props}
    />
  );
}
