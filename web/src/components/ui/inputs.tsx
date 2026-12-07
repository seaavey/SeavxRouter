import { Eye, EyeOff } from "lucide-react";
import {
  forwardRef,
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import { inputCls } from "./classes";

// Kontrol input melengkapi yang sudah ada di folder ini (SearchInput,
// Select, Checkbox). File ini hanya punya satu export: default, berisi
// semua komponennya. Pakai lewat satu impor ini:
//   import Inputs from "../components/ui/inputs";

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
 *     <Select id={selectId} aria-describedby={`${selectId}-hint`} ... />
 *   </Inputs.Field>
 *
 * Default yang disengaja untuk panel admin ini (kode, URL, key — bukan prosa):
 * autoComplete="off" dan spellCheck mati. Untuk field login sungguhan,
 * teruskan autoComplete="current-password" / "email" secara eksplisit.
 */

const labelCls = "mb-1 block text-[12px] font-medium text-ink";
const hintCls = "mt-1 text-[11.5px] text-faint";
const errorCls = "mt-1 text-[12px] break-words text-danger";

// Varian inputCls untuk keadaan error: string penuh yang dipilih utuh,
// bukan menimpa border-accent di kelas pemakai (urutan utility CSS tidak
// menjamin timpaan menang — lihat catatan btnIcon di ui/classes.ts).
const inputErrorCls =
  "w-full rounded-lg border border-danger bg-surface px-2.5 py-1.5 text-[13px] text-ink placeholder:text-faint outline-none transition-colors focus:border-danger focus:ring-2 focus:ring-danger/15 disabled:opacity-50";

const iconBtnCls =
  "flex h-7 w-7 items-center justify-center rounded-md text-faint transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none touch-manipulation motion-reduce:transition-none disabled:pointer-events-none disabled:opacity-40";

function RequiredMark() {
  return (
    <>
      <span aria-hidden="true" className="text-danger">
        {" "}
        *
      </span>
      <span className="sr-only"> (wajib)</span>
    </>
  );
}

/** Error menggantikan hint saat ada (pola add-model-dialog); keduanya tidak tampil sekaligus. */
function FieldMessage({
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
      <p id={errorId} aria-live="polite" className={errorCls}>
        {error}
      </p>
    );
  }
  if (hint) {
    return (
      <p id={hintId} className={hintCls}>
        {hint}
      </p>
    );
  }
  return null;
}

/** id otomatis + aria-describedby yang merujuk hint/error yang sedang tampil. */
function useFieldIds(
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
    <div className={`min-w-0 ${className}`}>
      {label && (
        <label htmlFor={htmlFor} className={labelCls}>
          {label}
          {required && <RequiredMark />}
        </label>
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
// TextInput — <input> satu baris dengan label/hint/error otomatis.
// Semua atribut native diteruskan (value, onChange, name, data-*, ref, ...),
// jadi pemakaian lama <input className={inputCls}> bisa diganti sebaris.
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
      <div className={`min-w-0 ${wrapperClassName}`}>
        {label && (
          <label htmlFor={id} className={labelCls}>
            {label}
            {required && <RequiredMark />}
          </label>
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
            className={`${error ? inputErrorCls : inputCls} ${mono ? "font-mono" : ""} ${leftSlot ? "pl-8" : ""} ${rightSlot ? "pr-9" : ""} touch-manipulation motion-reduce:transition-none disabled:cursor-not-allowed ${className}`}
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
        className={iconBtnCls}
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
  function NumberInput({ inputMode = "decimal", className = "", ...props }, ref) {
    return (
      <TextInput
        ref={ref}
        type="number"
        inputMode={inputMode}
        className={`tabular-nums ${className}`}
        {...props}
      />
    );
  },
);

// ---------------------------------------------------------------------------
// Textarea — sama seperti TextInput tapi multi-baris. spellCheck dibiarkan
// default browser (prosa lebih enak diperiksa); teruskan spellCheck={false}
// untuk textarea berisi kode.
// ---------------------------------------------------------------------------

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  mono?: boolean;
  wrapperClassName?: string;
}

const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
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
      <div className={`min-w-0 ${wrapperClassName}`}>
        {label && (
          <label htmlFor={id} className={labelCls}>
            {label}
            {required && <RequiredMark />}
          </label>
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
          className={`${error ? inputErrorCls : inputCls} resize-y leading-5 ${mono ? "font-mono" : ""} touch-manipulation motion-reduce:transition-none disabled:cursor-not-allowed ${className}`}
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

function RadioGroup<T extends string>({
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
    <div className={`min-w-0 ${className}`}>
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
          className={`grid gap-2 ${cols === 2 ? "grid-cols-2" : ""} ${gridClassName}`}
        >
          {options.map((opt) => {
            const active = value === opt.value;
            const optDisabled = disabled || !!opt.disabled;
            return (
              <label
                key={opt.value}
                className={`flex min-w-0 items-center gap-2 rounded-lg border px-3 py-2 text-[13px] transition-colors touch-manipulation motion-reduce:transition-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-bg ${
                  optDisabled
                    ? "cursor-not-allowed opacity-50"
                    : "cursor-pointer"
                } ${
                  active
                    ? "border-accent bg-accent-soft text-ink"
                    : "border-border bg-surface text-muted hover:border-border-strong hover:text-ink"
                }`}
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

// Satu-satunya export file ini: semua kontrol input dalam satu objek default.
//   import Inputs from "../components/ui/inputs";
//   <Inputs.TextInput ... /> <Inputs.PasswordInput ... />
export default {
  Field,
  TextInput,
  PasswordInput,
  NumberInput,
  Textarea,
  RadioGroup,
};
