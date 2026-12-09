import { Eye, EyeOff } from "lucide-react";
import {
  forwardRef,
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";
import cn from "@/lib/cn";
import Label from "./label";

// Input controls complementing the other controls in this folder
// (SearchInput, Select, Checkbox). The default export below bundles the
// *text* input controls; Textarea and RadioGroup are separate controls
// in their own files (./textarea, ./radiogroup):
//   import Inputs from "@/components/ui/inputs";
//   import Textarea from "@/components/ui/textarea";
//   import { RadioGroup } from "@/components/ui";
// The bare Input is a named export from this file (re-exported by the
// ui barrel); the shared field helpers (FieldMessage, useFieldIds) are
// exported for textarea.tsx and radiogroup.tsx; label styling and the
// required mark live in ./label, and the input/error class strings in
// ./classes.

/**
 * Kontrol form SeavxRouter, mengikuti Web Interface Guidelines:
 * label terhubung lewat htmlFor/id, hint & error terhubung lewat
 * aria-describedby, error diumumkan aria-live="polite", tombol ikon selalu
 * punya aria-label, fokus terlihat lewat ring, paste tidak pernah diblokir,
 * dan animasi dimatikan saat prefers-reduced-motion.
 *
 * Contoh:
 *   <Inputs.TextInput label="Base URL" name="base-url" type="url" inputMode="url"
 *     required error={errors.baseUrl} value={v} onChange={...}
 *     placeholder="https://api.example.com/v1…" />
 *   <Inputs.PasswordInput label="API key" name="api-key" error={errors.apiKey} ... />
 *   <Inputs.Field label="Tipe API" htmlFor={selectId}>
 *     <Select ...>
 *       <SelectTrigger id={selectId} aria-describedby={`${selectId}-hint`}>
 *         <SelectValue />
 *       </SelectTrigger>
 *       <SelectContent>…</SelectContent>
 *     </Select>
 *   </Inputs.Field>
 *
 * Default yang disengaja untuk panel admin ini (kode, URL, key — bukan prosa):
 * autoComplete="off" dan spellCheck mati. Untuk field login sungguhan,
 * teruskan autoComplete="current-password" / "email" secara eksplisit.
 */

// "w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[13px] text-ink placeholder:text-faint outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/15 disabled:opacity-50" / inputErrorCls live in ./classes (ui-internal); the error
// variant is picked as a whole string below so error styling never
// depends on utility order in the generated CSS.

/** Error menggantikan hint saat ada (pola add-model-dialog); keduanya tidak tampil sekaligus. */
export function FieldMessage({
  error,
  hint,
  errorId,
  hintId,
}: {
  error?: ReactNode;
  hint?: ReactNode;
  errorId: string;
  hintId: string;
}) {
  if (error) {
    return (
      <p
        id={errorId}
        aria-live="polite"
        className={"mt-1 text-[12px] break-words text-danger"}
      >
        {error}
      </p>
    );
  }
  if (hint) {
    return (
      <p id={hintId} className={"mt-1 text-[11.5px] text-faint"}>
        {hint}
      </p>
    );
  }
  return null;
}

/** id otomatis + aria-describedby yang merujuk hint/error yang sedang tampil. */
export function useFieldIds(
  idProp: string | undefined,
  describedByProp: string | undefined,
  hasError: boolean,
  hasHint: boolean,
) {
  const generatedId = useId();
  const id = idProp ?? generatedId;
  const hintId = `${id}-hint`;
  const errorId = `${id}-err`;
  const internal = hasError ? errorId : hasHint ? hintId : undefined;
  const describedBy =
    [describedByProp, internal].filter(Boolean).join(" ") || undefined;
  return { id, hintId, errorId, describedBy };
}

// ---------------------------------------------------------------------------
// Field — pembungkus label/hint/error untuk kontrol custom (Select, dll).
// Kontrol bawaan (TextInput dst.) sudah memasang ini sendiri; Field dipakai
// saat anaknya bukan komponen dari file ini, jadi id anak harus dipasang
// manual dan aria-describedby-nya menunjuk `${htmlFor}-hint` / `-err`.
// ---------------------------------------------------------------------------

function Field({
  label,
  hint,
  error,
  required = false,
  htmlFor,
  className = "",
  children,
}: {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  htmlFor?: string;
  className?: string;
  children: ReactNode;
}) {
  const generatedId = useId();
  const baseId = htmlFor ?? generatedId;
  return (
    <div className={cn("min-w-0", className)}>
      {label && (
        <Label htmlFor={htmlFor} required={required}>
          {label}
        </Label>
      )}
      {children}
      <FieldMessage
        error={error}
        hint={hint}
        errorId={`${baseId}-err`}
        hintId={`${baseId}-hint`}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Input — bare themed <input> (the "w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[13px] text-ink placeholder:text-faint outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/15 disabled:opacity-50" look) for call sites that
// manage their own label/error markup. Merged here from the former
// ./input.tsx so there is exactly one input module. For labeled fields
// with hint/error wiring, prefer TextInput below instead. Extra classes
// merge through cn(), so caller overrides win over "w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[13px] text-ink placeholder:text-faint outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/15 disabled:opacity-50".
// ---------------------------------------------------------------------------

export const Input = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement>
>(function Input({ className, ...props }, ref) {
  return (
    <input
      ref={ref}
      className={cn(
        "w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[13px] text-ink placeholder:text-faint outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/15 disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
});

// ---------------------------------------------------------------------------
// TextInput — <input> satu baris dengan label/hint/error otomatis.
// Semua atribut native diteruskan (value, onChange, name, data-*, ref, ...),
// jadi pemakaian lama <input className={"w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[13px] text-ink placeholder:text-faint outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/15 disabled:opacity-50"}> bisa diganti sebaris.
// leftSlot khusus ikon dekoratif; rightSlot untuk tombol (mis. sapu isi).
// ---------------------------------------------------------------------------

interface TextInputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  /** Font mono untuk kode, URL, ID, dan key. */
  mono?: boolean;
  leftSlot?: ReactNode;
  rightSlot?: ReactNode;
  wrapperClassName?: string;
}

const TextInput = forwardRef<HTMLInputElement, TextInputProps>(
  function TextInput(
    {
      label,
      hint,
      error,
      required = false,
      mono = false,
      leftSlot,
      rightSlot,
      wrapperClassName = "",
      className = "",
      id: idProp,
      "aria-describedby": describedByProp,
      "aria-invalid": invalidProp,
      autoComplete = "off",
      spellCheck = false,
      type = "text",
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
        <div className="relative">
          {leftSlot && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 flex -translate-y-1/2 items-center text-faint"
            >
              {leftSlot}
            </span>
          )}
          <input
            ref={ref}
            id={id}
            type={type}
            disabled={disabled}
            required={required || undefined}
            autoComplete={autoComplete}
            spellCheck={spellCheck}
            aria-invalid={error ? true : invalidProp}
            aria-describedby={describedBy}
            {...props}
            className={cn(
              error
                ? "w-full rounded-lg border border-danger bg-surface px-2.5 py-1.5 text-[13px] text-ink placeholder:text-faint outline-none transition-colors focus:border-danger focus:ring-2 focus:ring-danger/15 disabled:opacity-50"
                : "w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[13px] text-ink placeholder:text-faint outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/15 disabled:opacity-50",
              mono && "font-mono",
              leftSlot && "pl-8",
              rightSlot && "pr-9",
              "touch-manipulation motion-reduce:transition-none disabled:cursor-not-allowed",
              className,
            )}
          />
          {rightSlot && (
            <div className="absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center">
              {rightSlot}
            </div>
          )}
        </div>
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

// ---------------------------------------------------------------------------
// PasswordInput — TextInput dengan tombol tampil/sembunyi. Tombolnya <button>
// asli (bisa Tab + Enter/Space) dengan aria-label dan aria-pressed; klik mouse
// tidak memindahkan fokus dari input lewat onMouseDown preventDefault.
// ---------------------------------------------------------------------------

type PasswordInputProps = Omit<TextInputProps, "type">;

const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(
  function PasswordInput({ rightSlot, disabled, ...props }, ref) {
    const [show, setShow] = useState(false);
    const toggle = (
      <button
        type="button"
        disabled={disabled}
        aria-label={show ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
        aria-pressed={show}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setShow((v) => !v)}
        className={
          "flex h-7 w-7 items-center justify-center rounded-md text-faint transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none touch-manipulation motion-reduce:transition-none disabled:pointer-events-none disabled:opacity-40"
        }
      >
        {show ? (
          <EyeOff size={15} aria-hidden="true" />
        ) : (
          <Eye size={15} aria-hidden="true" />
        )}
      </button>
    );
    return (
      <TextInput
        ref={ref}
        type={show ? "text" : "password"}
        disabled={disabled}
        rightSlot={
          <>
            {toggle}
            {rightSlot}
          </>
        }
        {...props}
      />
    );
  },
);

// ---------------------------------------------------------------------------
// NumberInput — angka dengan keyboard desimal dan tabular-nums supaya kolom
// angka tidak bergeser saat mengetik. Nilai tetap string native; parsing
// Number(...) urusan pemakai saat submit.
// ---------------------------------------------------------------------------

type NumberInputProps = Omit<TextInputProps, "type">;

const NumberInput = forwardRef<HTMLInputElement, NumberInputProps>(
  function NumberInput(
    { inputMode = "decimal", className = "", ...props },
    ref,
  ) {
    return (
      <TextInput
        ref={ref}
        type="number"
        inputMode={inputMode}
        className={cn("tabular-nums", className)}
        {...props}
      />
    );
  },
);

// The text input controls are bundled in one default object (Textarea
// and RadioGroup are separate, in ./textarea and ./radiogroup):
//   import Inputs from "@/components/ui/inputs";
//   <Inputs.TextInput ... /> <Inputs.PasswordInput ... />
export default {
  Field,
  TextInput,
  PasswordInput,
  NumberInput,
};
