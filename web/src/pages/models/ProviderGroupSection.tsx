import { Checkbox, fmtNum } from "@/components/ui";
import ProviderAvatar from "@/components/ProviderAvatar";
import type { AdminModel } from "@/lib/apiTypes";
import type { ProviderGroup } from "./modelsCatalog";
import ModelRow from "./ModelRow";

/**
 * One provider block of the catalog: a sticky header (logo, name, counts and
 * the group checkbox) plus its model rows. Layout only; selection state and
 * handlers come from the page.
 */
export default function ProviderGroupSection({
  group,
  baseUrl,
  selection,
  selectedIds,
  pendingIds,
  onToggle,
  onCopy,
  onVisibility,
}: {
  group: ProviderGroup;
  baseUrl?: string;
  /** Group checkbox state (combo rows excluded) and its toggle. */
  selection: { all: boolean; some: boolean; toggle: (checked: boolean) => void };
  selectedIds: ReadonlySet<string>;
  pendingIds: ReadonlySet<string>;
  onToggle: (id: string, checked: boolean) => void;
  onCopy: (id: string) => void;
  onVisibility: (model: AdminModel) => void;
}) {
  return (
    <div>
      {/* Header grup menempel di bawah Topbar (h-14) selama grup itu
          masih digulir: nama provider dan hitungannya tetap terbaca
          saat menyusuri daftar model yang panjang. z-0 menahannya di
          bawah Topbar dan dock aksi. */}
      <div className="sticky top-14 z-0 flex items-center gap-2 border-b border-border bg-surface-2 px-3 py-2">
        {group.provider ? (
          <ProviderAvatar name={group.provider} baseUrl={baseUrl} size="sm" />
        ) : (
          <span
            aria-hidden="true"
            className="h-7 w-7 shrink-0 rounded-[7px] border border-dashed border-border"
          />
        )}
        <h2 className="min-w-0 truncate text-[12.5px] font-semibold text-ink">
          {group.provider || "Tanpa provider"}
        </h2>
        <span className="text-[11px] text-faint tabular-nums">
          {fmtNum(group.models.length)} model
          {group.hiddenCount > 0 && ` · ${fmtNum(group.hiddenCount)} tersembunyi`}
        </span>
        <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-[11px] text-muted">
          <Checkbox
            aria-label={`Pilih semua model ${group.provider || "tanpa provider"}`}
            checked={selection.all}
            indeterminate={selection.some}
            onChange={(e) => selection.toggle(e.target.checked)}
          />
          <span className="hidden sm:inline">Pilih</span>
        </label>
      </div>
      <ul className="divide-y divide-border">
        {group.models.map((m) => (
          <ModelRow
            key={m.id}
            model={m}
            checked={selectedIds.has(m.id)}
            pending={pendingIds.has(m.id)}
            onToggle={onToggle}
            onCopy={onCopy}
            onVisibility={onVisibility}
          />
        ))}
      </ul>
    </div>
  );
}
