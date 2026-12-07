import { useState } from "react";
import { Check, Copy, Eye, EyeOff, Loader2 } from "lucide-react";
import type { ProviderModelRow } from "../../lib/providers";

/**
 * Nama model itu sendiri adalah tombol salinnya: arahkan kursor ke nama lalu
 * klik untuk menyalin ID penuh. Ikon copy hanya muncul saat hover/fokus
 * (dan berubah jadi centang sesaat setelah tersalin) supaya kolom Aksi hanya
 * berisi aksi visibilitas. Tooltip membawa ID penuh, sekaligus tetap berguna
 * untuk nama yang terpotong truncate.
 */
export function CopyModelButton({
  id,
  hidden,
}: {
  id: string;
  hidden: boolean;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title={copied ? "Tersalin" : `${id} · klik untuk menyalin`}
      aria-label={`Salin model ${id}`}
      onClick={() => {
        void navigator.clipboard?.writeText(id).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        });
      }}
      className="group inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded text-left focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
    >
      <span
        className={`truncate font-mono text-[12px] transition-colors group-hover:text-accent ${
          hidden ? "text-faint" : "text-ink"
        }`}
      >
        {id}
      </span>
      <span
        aria-hidden="true"
        className={`shrink-0 transition-opacity ${
          copied
            ? "text-success opacity-100"
            : "text-faint opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
        }`}
      >
        {copied ? <Check size={11} /> : <Copy size={11} />}
      </span>
    </button>
  );
}

/**
 * Aksi visibilitas satu baris: sembunyikan model tampil, atau tampilkan
 * kembali model tersembunyi. Ditulis sebagai kelas penuh (bukan btnGhost/
 * btnPrimary dari ui) supaya tombolnya pas untuk baris tabel h-7 tanpa
 * menimpa utility tinggi/padding dari luar.
 */
export function ModelVisibilityButton({
  model,
  pending,
  disabled,
  onToggle,
}: {
  model: ProviderModelRow;
  pending: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const hidden = model.hidden;
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled || pending}
      title={
        disabled
          ? "Katalog admin tidak tersedia dari server"
          : hidden
            ? "Tampilkan kembali di katalog publik"
            : "Sembunyikan dari katalog publik"
      }
      aria-label={`${hidden ? "Tampilkan" : "Sembunyikan"} model ${model.id}`}
      className={`inline-flex h-7 items-center justify-center gap-1.5 rounded-md px-2 text-[12px] font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50 ${
        hidden
          ? "bg-accent text-white hover:bg-accent-hover"
          : "border border-border bg-surface text-ink hover:bg-surface-2"
      }`}
    >
      {pending ? (
        <Loader2 size={13} aria-hidden="true" className="animate-spin" />
      ) : hidden ? (
        <Eye size={13} aria-hidden="true" />
      ) : (
        <EyeOff size={13} aria-hidden="true" />
      )}
      <span className="hidden sm:inline">
        {pending ? "Memproses…" : hidden ? "Tampilkan" : "Sembunyikan"}
      </span>
    </button>
  );
}
