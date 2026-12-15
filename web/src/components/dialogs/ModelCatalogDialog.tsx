import { useEffect, useMemo, useRef, useState } from "react";
import type { ModelItem } from "@/lib/apiTypes";
import cn from "@/lib/cn";
import { Button, Checkbox, Input, ResponsiveDialog } from "@/components/ui";

// Rows rendered per provider group before the user expands it. Catalogs
// can hold thousands of models (aggregator providers list 3000+), and
// rendering every row at once freezes the tab.
const GROUP_PAGE_SIZE = 30;
const GROUP_PAGE_INCREMENT = 100;

/**
 * Second dialog for picking combo members from the /v1/models catalog.
 * Models are grouped by provider; typing matches both the model id and
 * its provider. Already-selected models stay visible but locked.
 * Checked models are reported in check order on confirm. Each group
 * renders only its first rows and expands incrementally on demand.
 */
export default function ModelCatalogDialog({
  models,
  selected,
  onClose,
  onConfirm,
}: {
  models: ModelItem[];
  selected: string[];
  onClose: () => void;
  onConfirm: (added: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [limits, setLimits] = useState<Record<string, number>>({});
  // Internal open state: stay mounted until ResponsiveDialog's exit
  // animation finishes, then report through onClosed. Confirm stashes
  // its payload in the ref so onClosed can tell confirm from cancel.
  const [open, setOpen] = useState(true);
  const confirmedRef = useRef<string[] | null>(null);

  // A new search starts from the capped view again, whatever was expanded.
  useEffect(() => {
    setLimits({});
  }, [query]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const byProvider = new Map<string, ModelItem[]>();
    for (const m of models) {
      // A combo can never be a member of another combo.
      if (m.id.startsWith("combo/")) continue;
      const matches =
        !q ||
        m.id.toLowerCase().includes(q) ||
        (m.owned_by ?? "").toLowerCase().includes(q);
      if (!matches) continue;
      const provider =
        m.owned_by?.trim() ||
        (m.id.includes("/") ? m.id.split("/")[0] : "") ||
        "Other";
      const items = byProvider.get(provider);
      if (items) {
        items.push(m);
      } else {
        byProvider.set(provider, [m]);
      }
    }
    return [...byProvider.entries()].map(([provider, items]) => ({
      provider,
      items,
    }));
  }, [models, query]);

  const toggle = (id: string) =>
    setChecked((prev) =>
      prev.includes(id) ? prev.filter((m) => m !== id) : [...prev, id],
    );

  return (
    <ResponsiveDialog
      open={open}
      size="lg"
      onClose={() => setOpen(false)}
      onClosed={() => {
        const added = confirmedRef.current;
        confirmedRef.current = null;
        if (added) onConfirm(added);
        else onClose();
      }}
      title="Select models"
      description="Check models to add them as combo members."
      footer={
        <>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            disabled={checked.length === 0}
            onClick={() => {
              confirmedRef.current = checked;
              setOpen(false);
            }}
          >
            {checked.length > 0
              ? `Add ${checked.length} ${checked.length === 1 ? "model" : "models"}`
              : "Add models"}
          </Button>
        </>
      }
    >
      <div className="mb-3 max-w-sm">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search models or providers…"
          aria-label="Search models"
          data-autofocus
        />
      </div>

      {groups.length === 0 ? (
        <p className="py-8 text-center text-[13px] text-muted">
          No matching models.
        </p>
      ) : (
        <div className="space-y-4">
          {groups.map((group) => {
            const limit = limits[group.provider] ?? GROUP_PAGE_SIZE;
            const visible = group.items.slice(0, limit);
            const remaining = group.items.length - visible.length;
            return (
              <section key={group.provider}>
                <h3 className="sticky top-0 z-10 flex items-center justify-between bg-surface py-1.5">
                  <span className="text-[12px] font-semibold text-ink">
                    {group.provider}
                  </span>
                  <span className="text-[11px] text-faint tabular-nums">
                    {group.items.length}
                  </span>
                </h3>
                <ul className="divide-y divide-border/60 border-y border-border/60">
                  {visible.map((m) => {
                    const locked = selectedSet.has(m.id);
                    const isChecked = locked || checked.includes(m.id);
                    return (
                      <li key={m.id}>
                        <label
                          className={cn(
                            "flex items-center gap-2.5 px-2 py-1.5",
                            locked
                              ? "cursor-default"
                              : "cursor-pointer hover:bg-surface-2",
                          )}
                        >
                          <Checkbox
                            checked={isChecked}
                            disabled={locked}
                            onChange={() => toggle(m.id)}
                            aria-label={m.id}
                          />
                          <span
                            className={cn(
                              "min-w-0 flex-1 truncate font-mono text-[12.5px]",
                              locked ? "text-faint" : "text-ink",
                            )}
                            title={m.id}
                          >
                            {m.id}
                          </span>
                          {locked && (
                            <span className="shrink-0 text-[11px] text-faint">
                              Already selected
                            </span>
                          )}
                        </label>
                      </li>
                    );
                  })}
                  {remaining > 0 && (
                    <li>
                      <button
                        type="button"
                        onClick={() =>
                          setLimits((prev) => ({
                            ...prev,
                            [group.provider]:
                              (prev[group.provider] ?? GROUP_PAGE_SIZE) +
                              GROUP_PAGE_INCREMENT,
                          }))
                        }
                        className="w-full px-2 py-1.5 text-center text-[12px] font-medium text-accent transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                      >
                        Show {Math.min(GROUP_PAGE_INCREMENT, remaining)}{" "}
                        more · {remaining} remaining
                      </button>
                    </li>
                  )}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </ResponsiveDialog>
  );
}
