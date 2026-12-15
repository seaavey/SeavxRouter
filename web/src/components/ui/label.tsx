import type { ReactNode } from "react";
import cn from "@/lib/cn";

// Shared form-label styling for the admin panel, used by the input
// controls in ./inputs and ./textarea and by plain dialog labels.

export function RequiredMark() {
  return (
    <>
      <span aria-hidden="true" className="text-danger">
        {" "}
        *
      </span>
      <span className="sr-only"> (required)</span>
    </>
  );
}

interface LabelProps {
  htmlFor?: string;
  required?: boolean;
  className?: string;
  children?: ReactNode;
}

export default function Label({
  htmlFor,
  required = false,
  className,
  children,
}: LabelProps) {
  return (
    <label htmlFor={htmlFor} className={cn("mb-1 block text-[12px] font-medium text-ink", className)}>
      {children}
      {required && <RequiredMark />}
    </label>
  );
}
