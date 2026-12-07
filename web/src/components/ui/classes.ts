// Kelas utilitas bersama untuk kontrol dan tombol. Diekspor sebagai string
// supaya bisa ditempel di elemen native maupun komponen (mis. `${inputCls} mt-1`).

export const inputCls =
  "w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[13px] text-ink placeholder:text-faint outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/15 disabled:opacity-50";

export const btnPrimary =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-accent px-3 text-[13px] font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg";

export const btnGhost =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-[13px] font-medium text-ink transition-colors hover:bg-surface-2 disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg";

// Tombol ikon persegi: varian btnGhost tanpa padding teks. Jangan menimpa
// px-2.5 dengan px-0 di kelas pemakai — urutan utility di CSS tidak menjamin
// px-0 menang, dan ikon bisa terhimpit sampai beberapa piksel.
export const btnIcon =
  "inline-flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-surface text-ink transition-colors hover:bg-surface-2 disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg";

export const btnDanger =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-danger/30 bg-surface px-2.5 text-[13px] font-medium text-danger transition-colors hover:bg-danger-soft disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-danger focus-visible:ring-offset-2 focus-visible:ring-offset-bg";
