import { useState } from "react";
import { Check, Copy, Eye, EyeOff, Loader2 } from "lucide-react";
import { Button } from "@/components/ui";
import type { ProviderModelRow } from "@/lib/providers";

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
 * Per-row visibility action: hide a shown model or unhide a hidden one.
 * Compact table-row sizing comes from size="sm"; cn() resolves the
 * conflicts (the variant's h-8/px-3/text-[13px]/rounded-lg lose).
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
    <Button
      variant={hidden ? "primary" : "ghost"}
      size="sm"
      className="whitespace-nowrap"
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
    </Button>
  );
}
