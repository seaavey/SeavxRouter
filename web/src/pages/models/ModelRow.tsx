import { Copy, Eye, EyeOff, FlaskConical } from "lucide-react";
import { Link } from "@tanstack/react-router";
import type { AdminModel } from "@/lib/apiTypes";
import {
  Button,
  Checkbox,
  StatusDot,
} from "@/components/ui";

export interface ModelRowProps {
  model: AdminModel;
  /** Keeper selection for the bulk "hide the rest" action. */
  checked: boolean;
  /** This row's visibility toggle is in flight. */
  pending?: boolean;
  onToggle: (id: string, checked: boolean) => void;
  onCopy: (id: string) => void;
  onVisibility: (model: AdminModel) => void;
}

/**
 * One model in the catalog: keeper checkbox, mono id (plus display name and
 * custom marker when they add information), row-attached copy/playground
 * actions, and the visibility state with its toggle. The row keeps its height
 * on every breakpoint; secondary actions reveal on hover/focus and stay
 * visible on touch, where hover does not exist.
 */
export default function ModelRow({
  model,
  checked,
  pending = false,
  onToggle,
  onCopy,
  onVisibility,
}: ModelRowProps) {
  const { id, name, hidden, custom } = model;
  // Combo IDs are managed on the Combo page and are never hideable, so their
  // row shows no visibility toggle or keeper checkbox either.
  const isCombo = id.startsWith("combo/");

  return (
    <li className="group flex min-h-10 items-center gap-2 px-3 py-1.5 transition-colors hover:bg-surface-2/40">
      {isCombo ? (
        <span aria-hidden="true" className="ml-0.5 h-4 w-4 shrink-0" />
      ) : (
        <Checkbox
          aria-label={`Pilih ${id}`}
          checked={checked}
          onChange={(e) => onToggle(id, e.target.checked)}
          className="ml-0.5"
        />
      )}

      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-mono text-[12.5px] leading-5 text-ink">
            {id}
          </span>
          {custom && (
            <span className="shrink-0 text-[10.5px] font-medium text-muted">
              custom
            </span>
          )}
        </div>
        {name && name !== id && (
          <p className="truncate text-[11px] leading-4 text-faint">{name}</p>
        )}
      </div>

      <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 max-sm:opacity-100">
        <Button
          variant="icon"
          size="sm"
          onClick={() => onCopy(id)}
          aria-label={`Salin ${id}`}
          title="Salin ID model"
          className="h-7 w-7 border-transparent bg-transparent text-faint hover:text-ink"
        >
          <Copy size={14} aria-hidden="true" />
        </Button>
        <Link
          to="/playground"
          search={{ model: id }}
          aria-label={`Uji ${id} di Playground`}
          title="Uji di Playground"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-faint transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          <FlaskConical size={14} aria-hidden="true" />
        </Link>
      </div>

      {/* Di layar sempit tombol visibilitas hanya ikon, jadi statusnya harus
          tetap punya teks (bukan disembunyikan) agar terlihat tanpa hover. */}
      <div className="flex shrink-0 items-center gap-1">
        <span className="inline-flex w-[78px] items-center justify-end gap-1.5 text-[11px] text-muted max-sm:w-auto">
          {hidden ? (
            <>
              <StatusDot tone="neutral" />
              Tersembunyi
            </>
          ) : (
            <span className="text-faint max-sm:hidden">Tampil</span>
          )}
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onVisibility(model)}
          disabled={pending || isCombo}
          aria-label={
            isCombo
              ? `${id} adalah combo, tidak bisa disembunyikan`
              : hidden
                ? `Tampilkan ${id}`
                : `Sembunyikan ${id}`
          }
          title={isCombo ? "Combo dikelola di halaman Combo" : undefined}
          className="h-8 gap-1.5 border-transparent bg-transparent px-2 text-muted hover:text-ink disabled:hover:text-muted"
        >
          {hidden ? (
            <Eye size={14} aria-hidden="true" />
          ) : (
            <EyeOff size={14} aria-hidden="true" />
          )}
          <span className="hidden lg:inline">
            {isCombo ? "Combo" : hidden ? "Tampilkan" : "Sembunyikan"}
          </span>
        </Button>
      </div>
    </li>
  );
}
