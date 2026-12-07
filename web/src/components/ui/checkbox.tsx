import { useEffect, useRef, type InputHTMLAttributes } from "react";

/**
 * Checkbox native dengan gaya tema murni Tailwind.
 *
 * Kotak rounded terisi aksen saat checked/indeterminate; centangnya SVG
 * putih lewat `checked:after:bg-[url(...)]`, strip-nya blok putih lewat
 * `indeterminate:after:*`.
 *
 * `indeterminate` tidak bisa diatur lewat atribut/JSX, jadi nilainya
 * disinkronkan ke properti DOM lewat ref — dipakai header "pilih semua" saat
 * sebagian baris terpilih.
 */
const checkboxCls =
  "inline-grid h-4 w-4 shrink-0 cursor-pointer appearance-none place-content-center rounded-[4px] border border-border-strong bg-surface align-middle transition-colors hover:border-accent checked:border-accent checked:bg-accent indeterminate:border-accent indeterminate:bg-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg focus-visible:outline-none disabled:cursor-default disabled:opacity-40 disabled:hover:border-border-strong checked:after:h-[10px] checked:after:w-[10px] checked:after:bg-[url('data:image/svg+xml,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27%20viewBox=%270%200%2016%2016%27%20fill=%27none%27%3E%3Cpath%20d=%27M3.5%208.5l3%203%206-7%27%20stroke=%27white%27%20stroke-width=%272%27%20stroke-linecap=%27round%27%20stroke-linejoin=%27round%27/%3E%3C/svg%3E')] checked:after:bg-center checked:after:bg-contain checked:after:bg-no-repeat checked:after:content-[''] indeterminate:after:h-[2px] indeterminate:after:w-[8px] indeterminate:after:rounded-[1px] indeterminate:after:bg-white indeterminate:after:content-['']";

export function Checkbox({
  indeterminate = false,
  className = "",
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { indeterminate?: boolean }) {
  const ref = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);

  return (
    <input
      ref={ref}
      type="checkbox"
      className={`${checkboxCls} ${className}`.trim()}
      {...props}
    />
  );
}
