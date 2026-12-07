import { useState } from "react";
import { Plus } from "lucide-react";
import type { PricingEntry } from "@/lib/apiTypes";
import { PriceOverrideDialog } from "@/components/dialogs";
import { Button, Card, EmptyState } from "@/components/ui";

/** Prices are per-1M-token rates; keep up to 4 decimals so $0.125 stays exact. */
function fmtPrice(n: number): string {
  return `$${Number(n.toFixed(4))}`;
}

/**
 * Effective price table from GET /v1/admin/pricing, with per-key override
 * editing. When no pricing file is configured the dialog warns that the
 * override only lives until restart.
 */
export default function PricingCard({
  entries,
  source,
  pricingFile,
  pending,
}: {
  entries: PricingEntry[];
  source?: string;
  pricingFile?: string;
  pending: boolean;
}) {
  const [editing, setEditing] = useState<PricingEntry | "new" | null>(null);
  const subtitle = pending
    ? "Memuat harga efektif…"
    : `${entries.length} harga efektif${source ? ` · sumber: ${source}` : ""}${
        pricingFile ? ` · file: ${pricingFile}` : " · tanpa file pricing (override hanya sampai restart)"
      }`;

  return (
    <Card
      title="Harga efektif"
      subtitle={subtitle}
      actions={
        <Button size="sm" onClick={() => setEditing("new")}>
          <Plus size={13} aria-hidden="true" />
          Override harga
        </Button>
      }
      bodyClassName="!px-0 !py-0"
    >
      {pending ? (
        <p className="px-4 py-3 text-[13px] text-muted">Memuat…</p>
      ) : entries.length === 0 ? (
        <div className="px-4 py-3">
          <EmptyState
            title="Tidak ada harga"
            hint="Server belum melaporkan tabel harga. Tambahkan override untuk model yang ingin dicatat biayanya."
          />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-border text-[11px] text-faint">
                <th className="px-4 py-2 font-medium">Kunci model / prefix</th>
                <th className="px-3 py-2 text-right font-medium">Input</th>
                <th className="px-3 py-2 text-right font-medium">Output</th>
                <th className="px-3 py-2 text-right font-medium">Cached</th>
                <th className="px-4 py-2 text-right font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.key} className="border-b border-border/60 last:border-0">
                  <td className="px-4 py-2 font-mono text-[12.5px]">{entry.key}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtPrice(entry.input)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtPrice(entry.output)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtPrice(entry.cached)}</td>
                  <td className="px-4 py-2 text-right">
                    <Button variant="ghost" size="sm" onClick={() => setEditing(entry)}>
                      Override
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <PriceOverrideDialog
          initial={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </Card>
  );
}
