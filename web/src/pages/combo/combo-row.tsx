import { ArrowDown, ArrowUp, Pencil, RotateCcw, Trash2 } from "lucide-react";
import {
  Badge,
  btnDanger,
  btnGhost,
  btnIcon,
  btnPrimary,
} from "../../components/ui";

/**
 * Satu baris daftar combo: identitas, tombol edit/hapus, daftar anggota
 * (urutan = prioritas fallback), dan aksi simpan/batal saat urutan diubah.
 */
export function ComboRow({
  name,
  memberCount,
  order,
  dirty,
  saving,
  onMove,
  onSave,
  onDiscard,
  onEdit,
  onDelete,
}: {
  name: string;
  /** Jumlah anggota versi server (untuk badge; draft bisa berbeda urutan). */
  memberCount: number;
  order: string[];
  dirty: boolean;
  saving: boolean;
  onMove: (index: number, delta: -1 | 1) => void;
  onSave: () => void;
  onDiscard: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-mono text-[13px] font-medium text-ink">{name}</p>
            <Badge>{memberCount} model</Badge>
            {dirty && <Badge tone="warning">urutan belum disimpan</Badge>}
          </div>
          <p className="text-[11px] text-faint">combo/{name}</p>
        </div>
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={onEdit} className={btnGhost}>
            <Pencil size={12} aria-hidden="true" />
            Edit
          </button>
          <button type="button" onClick={onDelete} className={btnDanger}>
            <Trash2 size={12} aria-hidden="true" />
            Hapus
          </button>
        </div>
      </div>

      <ol className="mt-2 space-y-1">
        {order.map((m, i) => (
          <li
            key={`${m}-${i}`}
            className="flex items-center gap-2 rounded-md border border-border bg-bg px-2 py-1"
          >
            <span className="w-5 shrink-0 text-right text-[11px] text-faint tabular-nums">
              {i + 1}
            </span>
            <span
              className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink"
              title={m}
            >
              {m}
            </span>
            {i === 0 && order.length > 1 && (
              <span className="hidden shrink-0 text-[10.5px] text-faint sm:inline">
                prioritas utama
              </span>
            )}
            <button
              type="button"
              onClick={() => onMove(i, -1)}
              disabled={i === 0 || saving}
              aria-label={`Naikkan prioritas ${m}`}
              title="Naikkan prioritas"
              className={btnIcon}
            >
              <ArrowUp size={12} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onMove(i, 1)}
              disabled={i === order.length - 1 || saving}
              aria-label={`Turunkan prioritas ${m}`}
              title="Turunkan prioritas"
              className={btnIcon}
            >
              <ArrowDown size={12} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ol>

      {dirty && (
        <div className="mt-2 flex items-center gap-2">
          <button
            type="button"
            onClick={onSave}
            disabled={saving}
            className={btnPrimary}
          >
            {saving ? "Menyimpan…" : "Simpan urutan"}
          </button>
          <button
            type="button"
            onClick={onDiscard}
            disabled={saving}
            className={btnGhost}
          >
            <RotateCcw size={12} aria-hidden="true" />
            Batal
          </button>
        </div>
      )}
    </li>
  );
}
