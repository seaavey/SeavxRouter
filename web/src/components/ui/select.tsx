import type { SelectHTMLAttributes } from "react";

// Panah native browser diganti chevron SVG (abu netral, terbaca di tema
// terang maupun gelap) lewat background-image Tailwind, dengan ruang kanan
// khusus supaya teks opsi tidak menabrak panah. Dropdown opsinya tetap
// memakai menu native sistem operasi.
const selectBase =
  "cursor-pointer appearance-none bg-surface-2 bg-no-repeat pr-7 transition-colors [background-position:right_0.45rem_center] [background-size:14px] bg-[url('data:image/svg+xml,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27%20viewBox=%270%200%2016%2016%27%20fill=%27none%27%3E%3Cpath%20d=%27M3.5%205.5l4.5%204.5%204.5-4.5%27%20stroke=%27%23999999%27%20stroke-width=%272%27%20stroke-linecap=%27round%27%20stroke-linejoin=%27round%27/%3E%3C/svg%3E')] hover:border-border-strong disabled:cursor-default disabled:opacity-50 disabled:hover:border-border";

// Select toolbar: tinggi tetap, lebar mengikuti isi (tanpa w-full).
export const selectCls = `${selectBase} h-8 rounded-lg border border-border pl-2 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15`;

// Varian ringkas untuk kontrol padat (footer pagination, filter tabel).
export const selectCompactCls = `${selectBase} h-7 rounded-md border border-border pl-2 text-[12px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15`;

/**
 * Select native bertema. `size="sm"` dipakai untuk kontrol padat seperti
 * "baris per halaman"; ukuran default pas untuk toolbar halaman.
 * Atribut `size` bawaan <select> (jumlah baris terlihat) di-omit karena di sini
 * namanya dipakai untuk varian tinggi.
 */
export function Select({
  size = "md",
  className = "",
  ...props
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, "size"> & {
  size?: "md" | "sm";
}) {
  const base = size === "sm" ? selectCompactCls : selectCls;
  return <select className={`${base} ${className}`.trim()} {...props} />;
}
