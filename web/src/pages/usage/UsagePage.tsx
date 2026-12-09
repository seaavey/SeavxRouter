import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import {
  usageGroupedQueryOptions,
  type UsageGroupBy,
  type UsageRange,
} from "@/lib/queries";
import { downloadCsv } from "@/lib/csv";
import cn from "@/lib/cn";
import {
  Button,
  Card,
  EmptyState,
  ErrorBox,
  PageHeader,
  Progress,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Stat,
  fmtCompact,
  fmtNum,
  fmtPercent,
  fmtUsd,
} from "@/components/ui";
import StatSkeleton from "@/components/skeletons/shared/StatSkeleton";

const RANGES: { value: UsageRange | "all"; label: string }[] = [
  { value: "24h", label: "24 jam" },
  { value: "7d", label: "7 hari" },
  { value: "30d", label: "30 hari" },
  { value: "all", label: "Semua" },
];

const GROUP_LABELS: Record<Exclude<UsageGroupBy, "day" | "hour">, string> = {
  provider: "Provider",
  model: "Model",
  user: "User / tenant",
  endpoint: "Endpoint",
};

/**
 * Usage ledger breakdown: request/token/cost totals plus the grouped rows
 * for the selected dimension, with CSV export of the visible grouping.
 */
export default function UsagePage() {
  const [range, setRange] = useState<UsageRange | "all">("7d");
  const [groupBy, setGroupBy] = useState<UsageGroupBy>("provider");
  const usageQ = useQuery(usageGroupedQueryOptions(groupBy, range));

  const totals = usageQ.data?.totals;
  const rows = useMemo(
    () => [...(usageQ.data?.data ?? [])].sort((a, b) => b.cost_usd - a.cost_usd),
    [usageQ.data],
  );
  const maxCost = rows[0]?.cost_usd ?? 0;
  const groupLabel = groupBy === "day" || groupBy === "hour" ? "Periode" : GROUP_LABELS[groupBy];

  const exportCsv = () => {
    downloadCsv(`seavxrouter-usage-${groupBy}-${range}.csv`, [
      ["group", "requests", "prompt_tokens", "completion_tokens", "thinking_tokens", "cached_tokens", "total_tokens", "cost_usd"],
      ...rows.map((r) => [
        r.key, r.requests, r.prompt_tokens, r.completion_tokens,
        r.thinking_tokens, r.cached_tokens, r.total_tokens, r.cost_usd,
      ]),
    ]);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Usage"
        description="Rincian pemakaian dan biaya dari ledger server, dikelompokkan per dimensi pilihan."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={groupBy}
              onValueChange={(value) => setGroupBy(value as UsageGroupBy)}
            >
              <SelectTrigger aria-label="Kelompokkan berdasarkan">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="provider">Per provider</SelectItem>
                <SelectItem value="model">Per model</SelectItem>
                <SelectItem value="user">Per user / tenant</SelectItem>
                <SelectItem value="endpoint">Per endpoint</SelectItem>
                <SelectItem value="day">Per hari</SelectItem>
                <SelectItem value="hour">Per jam</SelectItem>
              </SelectContent>
            </Select>
            <div
              className="flex gap-0.5 rounded-lg border border-border bg-surface p-0.5"
              role="group"
              aria-label="Rentang waktu"
            >
              {RANGES.map((r) => (
                <button
                  key={r.value}
                  onClick={() => setRange(r.value)}
                  aria-pressed={range === r.value}
                  className={cn(
                    "h-7 rounded-md px-2.5 text-[12px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                    range === r.value ? "bg-surface-2 text-ink" : "text-muted hover:text-ink",
                  )}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <Button variant="ghost" onClick={exportCsv} disabled={rows.length === 0}>
              <Download size={14} aria-hidden="true" />
              Export CSV
            </Button>
          </div>
        }
      />

      {usageQ.isPending ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <StatSkeleton />
          <StatSkeleton />
          <StatSkeleton />
        </div>
      ) : usageQ.isError ? (
        <ErrorBox error={usageQ.error} onRetry={() => void usageQ.refetch()} />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Stat label="Total request" value={fmtNum(totals?.requests)} />
            <Stat
              label="Total token"
              value={fmtCompact(totals?.total_tokens)}
              hint={totals ? `${fmtCompact(totals.prompt_tokens)} input · ${fmtCompact(totals.completion_tokens)} output` : undefined}
            />
            <Stat label="Total biaya" value={fmtUsd(totals?.cost_usd)} hint="Estimasi dari tabel harga efektif" />
          </div>

          <Card
            title={`Per ${groupLabel.toLowerCase()}`}
            subtitle={`${rows.length} kelompok pada rentang ini`}
            bodyClassName="!px-0 !py-0"
          >
            {rows.length === 0 ? (
              <div className="px-4 py-3">
                <EmptyState
                  title="Tidak ada pemakaian pada rentang ini"
                  hint="Kirim request ke API atau perluas rentang waktu."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-border text-[11px] text-faint">
                      <th className="px-4 py-2 font-medium">{groupLabel}</th>
                      <th className="px-3 py-2 text-right font-medium">Request</th>
                      <th className="px-3 py-2 text-right font-medium">Token</th>
                      <th className="px-3 py-2 text-right font-medium">Biaya</th>
                      <th className="px-4 py-2 font-medium">Porsi biaya</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.key} className="border-b border-border/60 last:border-0">
                        <td className="max-w-72 truncate px-4 py-2 font-mono text-[12.5px]" title={row.key}>
                          {row.key || "—"}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{fmtNum(row.requests)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{fmtCompact(row.total_tokens)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{fmtUsd(row.cost_usd)}</td>
                        <td className="px-4 py-2">
                          <span className="flex items-center gap-2">
                            <Progress
                              value={maxCost > 0 ? (row.cost_usd / maxCost) * 100 : 0}
                              className="w-28 shrink-0"
                              aria-label={`Porsi biaya ${row.key}`}
                            />
                            <span className="text-[11.5px] text-muted tabular-nums">
                              {fmtPercent(totals && totals.cost_usd > 0 ? (row.cost_usd / totals.cost_usd) * 100 : 0)}
                            </span>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
