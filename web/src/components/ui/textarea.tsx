import {
  forwardRef,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import cn from "@/lib/cn";
import { FieldMessage, useFieldIds } from "./inputs";
import Label from "./label";

// Multi-line counterpart of Inputs.TextInput. spellCheck keeps the browser
// default (prose reads better spell-checked); pass spellCheck={false} for
// textareas holding code. Import it directly:
//   import Textarea from "@/components/ui/textarea";
// or from the ui barrel: `import { Textarea } from "@/components/ui"`.

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  mono?: boolean;
  wrapperClassName?: string;
}

export default forwardRef<HTMLTextAreaElement, TextareaProps>(
  function Textarea(
    {
      label,
      hint,
      error,
      required = false,
      mono = false,
      wrapperClassName = "",
      className = "",
      id: idProp,
      "aria-describedby": describedByProp,
      "aria-invalid": invalidProp,
      autoComplete = "off",
      rows = 3,
      disabled,
      ...props
    },
    ref,
  ) {
    const { id, hintId, errorId, describedBy } = useFieldIds(
      idProp,
      describedByProp,
      !!error,
      !!hint,
    );
    return (
      <div className={cn("min-w-0", wrapperClassName)}>
        {label && (
          <Label htmlFor={id} required={required}>
            {label}
          </Label>
        )}
        <textarea
          ref={ref}
          id={id}
          rows={rows}
          disabled={disabled}
          required={required || undefined}
          autoComplete={autoComplete}
          aria-invalid={error ? true : invalidProp}
          aria-describedby={describedBy}
          {...props}
          className={cn(
            error
              ? "w-full rounded-lg border border-danger bg-surface px-2.5 py-1.5 text-[13px] text-ink placeholder:text-faint outline-none transition-colors focus:border-danger focus:ring-2 focus:ring-danger/15 disabled:opacity-50"
              : "w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[13px] text-ink placeholder:text-faint outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/15 disabled:opacity-50",
            "resize-y leading-5",
            mono && "font-mono",
            "touch-manipulation motion-reduce:transition-none disabled:cursor-not-allowed",
            className,
          )}
        />
        <FieldMessage
          error={error}
          hint={hint}
          errorId={errorId}
          hintId={hintId}
        />
      </div>
    );
  },
);
