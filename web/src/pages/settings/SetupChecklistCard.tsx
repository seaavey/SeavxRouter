import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Circle } from "lucide-react";
import type { AdminStatus } from "@/lib/apiTypes";
import { quotaQueryOptions } from "@/lib/queries";
import { Card } from "@/components/ui";
import KeyValueSkeleton from "@/components/skeletons/shared/KeyValueSkeleton";
import cn from "@/lib/cn";

interface ChecklistItem {
  ok: boolean;
  warn: boolean;
  label: string;
  hint: string;
}

/**
 * First-run setup checklist derived from admin status + quota. Warn items
 * are things an operator should fix (open server, dead token); neutral
 * circles are optional features that are simply off.
 */
export default function SetupChecklistCard({
  status,
  pending,
}: {
  status: AdminStatus | undefined;
  pending: boolean;
}) {
  const quotaQ = useQuery(quotaQueryOptions());
  const quota = quotaQ.data?.data ?? [];
  const accounts = quota.flatMap((p) => p.accounts ?? []);
  const anyReady = accounts.some((a) => a.status !== "limited");
  const anyExpired = accounts.some(
    (a) => a.access_token_expires_at && new Date(a.access_token_expires_at).getTime() <= Date.now(),
  );

  const items: ChecklistItem[] = status
    ? [
        {
          ok: status.auth_enabled === true,
          warn: status.auth_enabled === false,
          label: "Master API key aktif",
          hint:
            status.auth_enabled === false
              ? "Server terbuka tanpa autentikasi. Jalankan ulang dengan -api-key <kunci>."
              : "Panel dan rute operator dilindungi master key.",
        },
        {
          ok: (status.providers ?? 0) > 0,
          warn: (status.providers ?? 0) === 0,
          label: "Minimal satu provider terkonfigurasi",
          hint: "Login lewat CLI: seavxrouter login <provider>, atau tambahkan provider custom.",
        },
        {
          ok: anyReady && !anyExpired,
          warn: anyExpired || (accounts.length > 0 && !anyReady),
          label: "Ada akun yang siap dipakai",
          hint: anyExpired
            ? "Ada token kedaluwarsa — login ulang provider terkait dari terminal."
            : "Akun dengan status limited tetap bisa dilalui request bila ada akun lain yang siap.",
        },
        {
          ok: (status.models ?? 0) > 0,
          warn: (status.models ?? 0) === 0,
          label: "Model tersedia",
          hint: "Katalog model kosong — periksa login provider dan koneksinya.",
        },
        {
          ok: status.usage_db === true,
          warn: false,
          label: "Usage DB aktif",
          hint: "Opsional tapi disarankan: tanpa ini biaya dan budget tenant tidak tercatat.",
        },
        {
          ok: status.keys_db === true,
          warn: false,
          label: "Keys DB aktif",
          hint: "Hanya perlu bila ingin API key tenant (multi-tenant).",
        },
      ]
    : [];

  return (
    <Card title="Checklist setup" subtitle="Hal-hal dasar yang sebaiknya sudah beres di instalasi baru">
      {pending || quotaQ.isPending ? (
        <KeyValueSkeleton rows={5} cols={1} />
      ) : (
        <ul className="space-y-2.5">
          {items.map((item) => (
            <li key={item.label} className="flex gap-2.5 text-[13px]">
              {item.ok ? (
                <CheckCircle2 size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-success" />
              ) : item.warn ? (
                <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-warning" />
              ) : (
                <Circle size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-faint" />
              )}
              <span className={cn("min-w-0", item.ok ? "text-ink" : "text-muted")}>
                <span className="font-medium">{item.label}</span>
                <span className="block text-[12px] text-muted">{item.hint}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
