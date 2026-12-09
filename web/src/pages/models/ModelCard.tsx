import { Badge, Button, Checkbox, fmtProvider } from "@/components/ui";
import { Copy, FlaskConical } from "lucide-react";
import cn from "@/lib/cn";
import { Link } from "@tanstack/react-router";
import type { AdminModel } from "@/lib/apiTypes";

export interface ModelCardProps {
  model: AdminModel;
  checked: boolean;
  onToggle: (id: string, checked: boolean) => void;
  onCopy: (id: string) => void;
  onVisibility: (m: AdminModel) => void;
}

/**
 * Kartu satu model dalam katalog grid. Tiap kartu berisi identitas model,
 * provider, status visibilitas, dan aksi cepat (salin ID, uji di Playground,
 * tampilkan/sembunyikan). Checkbox di pojok untuk bulk "Sembunyikan sisanya".
 */
export default function ModelCard({
  model,
  checked,
  onToggle,
  onCopy,
  onVisibility,
}: ModelCardProps) {
  const { id, name, owned_by, hidden, custom } = model;

  return (
    <div
      className={cn(
        "group flex h-full flex-col rounded-xl border border-border bg-surface p-3",
        "hover:bg-surface-2 transition-colors",
      )}
    >
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="min-w-0">
          <div className="font-mono font-semibold text-[13px] text-ink truncate">
            {id}
          </div>
          {name && name !== id && (
            <div className="text-[11.5px] text-faint truncate">{name}</div>
          )}
        </div>
        <Checkbox
          aria-label={`Tetap tampilkan ${id}`}
          checked={checked}
          onChange={(e) => onToggle(id, e.target.checked)}
          className="shrink-0"
        />
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <Badge tone="neutral">{fmtProvider(owned_by)}</Badge>
        {hidden ? (
          <Badge tone="neutral">tersembunyi</Badge>
        ) : (
          <Badge tone="success">tampil</Badge>
        )}
        {custom && <Badge tone="accent">custom</Badge>}
      </div>

      <div className="mt-auto flex items-center justify-between gap-2 border-t border-border/50 pt-2">
        <div className="flex items-center gap-1">
          <Button
            variant="icon"
            size="sm"
            onClick={() => onCopy(id)}
            aria-label={`Salin ${id}`}
            title="Salin ID model"
            className="border-transparent bg-transparent text-faint hover:bg-surface-2 hover:text-ink"
          >
            <Copy size={13} aria-hidden="true" />
          </Button>
          <Link
            to="/playground"
            search={{ model: id }}
            aria-label={`Uji ${id} di Playground`}
            title="Uji di Playground"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-faint transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            <FlaskConical size={13} aria-hidden="true" />
          </Link>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onVisibility(model)}
        >
          {hidden ? "Tampilkan" : "Sembunyikan"}
        </Button>
      </div>
    </div>
  );
}
