import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, RefreshCw } from "lucide-react";
import { auditQueryOptions } from "@/lib/queries";
import { downloadCsv } from "@/lib/csv";
import useDelayedBusy from "@/hooks/useDelayedBusy";
import {
  Button,
  Card,
  EmptyState,
  ErrorBox,
  PageHeader,
  fmtTime,
} from "@/components/ui";
import ListSkeleton from "@/components/skeletons/shared/ListSkeleton";

/**
 * Admin audit trail: every mutation made with the master key (keys, combos,
 * model visibility, providers, pricing, compression), newest first.
 * Recorded best-effort in the usage DB alongside the request ledger.
 */
export default function AuditPage() {
  const auditQ = useQuery(auditQueryOptions(200));
  const entries = auditQ.data?.data ?? [];
  const [refreshing, setRefreshing] = useState(false);
  const refreshSkeleton = useDelayedBusy(refreshing, 120);

  const refresh = () => {
    if (refreshing) return;
    setRefreshing(true);
    void auditQ.refetch().finally(() => setRefreshing(false));
  };

  const exportCsv = () => {
    downloadCsv("seavxrouter-audit.csv", [
      ["timestamp", "actor", "action", "target", "detail"],
      ...entries.map((e) => [e.ts, e.actor, e.action, e.target, e.detail ?? ""]),
    ]);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Audit"
        description="Jejak perubahan yang dibuat dengan master key: key tenant, combo, model, provider, harga, dan kompresi."
        actions={
          <div className="flex gap-2">
            <Button variant="ghost" onClick={exportCsv} disabled={entries.length === 0}>
              <Download size={14} aria-hidden="true" />
              Export CSV
            </Button>
            <Button variant="ghost" onClick={refresh} disabled={refreshing}>
              <RefreshCw size={14} aria-hidden="true" className={refreshing ? "animate-spin" : undefined} />
              {refreshing ? "Memuat ulang…" : "Muat ulang"}
            </Button>
          </div>
        }
      />

      <Card title="Aktivitas admin" subtitle={`${entries.length} entri terbaru`} bodyClassName="!px-0 !py-0">
        {auditQ.isPending || refreshSkeleton ? (
          <ListSkeleton rows={6} />
        ) : auditQ.isError ? (
          <div className="px-4 py-3">
            <ErrorBox error={auditQ.error} onRetry={() => void auditQ.refetch()} />
          </div>
        ) : entries.length === 0 ? (
          <div className="px-4 py-3">
            <EmptyState
              title="Belum ada aktivitas tercatat"
              hint="Perubahan admin seperti membuat key atau combo akan tercatat di sini."
            />
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {entries.map((e) => (
              <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2.5 text-[12.5px]">
                <span className="text-faint tabular-nums">{fmtTime(e.ts)}</span>
                <span className="font-mono font-medium">{e.action}</span>
                {e.target && (
                  <span className="min-w-0 font-mono break-all text-muted">
                    {e.target}
                  </span>
                )}
                {e.detail && (
                  <span className="max-w-full truncate text-muted" title={e.detail}>
                    {e.detail}
                  </span>
                )}
                <span className="ml-auto shrink-0 text-[11px] text-faint">{e.actor}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
