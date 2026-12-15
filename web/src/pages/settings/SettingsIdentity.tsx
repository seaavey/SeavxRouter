import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import type { AdminStatus, ProviderQuota } from "@/lib/apiTypes";
import { isUnusableStatus } from "@/lib/accountStatus";
import { Badge, Skeleton, StatusDot, fmtNum, fmtUptime } from "@/components/ui";
import CopyValue from "./CopyValue";

function Fact({
  label,
  children,
  pending,
  width = "w-24",
}: {
  label: string;
  children: ReactNode;
  pending: boolean;
  width?: string;
}) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-medium text-faint">{label}</p>
      {pending ? (
        <Skeleton className={`mt-1.5 h-4 ${width}`} />
      ) : (
        <p className="mt-0.5 truncate text-[13px] text-ink">{children}</p>
      )}
    </div>
  );
}

/** One readiness item: only the ones worth acting on get rendered. */
export interface ReadinessItem {
  tone: "danger" | "warning";
  title: string;
  detail: string;
  to?: string;
}

/**
 * Derive the readiness items from the status payload and the quota
 * accounts. Everything healthy is omitted on purpose: this strip answers
 * "is anything wrong right now", not "list every subsystem".
 */
export function readinessItems(
  status: AdminStatus | undefined,
  accounts: ProviderQuota["accounts"],
): ReadinessItem[] {
  if (!status) return [];
  const items: ReadinessItem[] = [];
  if (status.auth_enabled === false) {
    items.push({
      tone: "danger",
      title: "Server terbuka tanpa autentikasi",
      detail: "Jalankan ulang dengan -api-key untuk memproteksi panel dan /v1/*.",
    });
  }
  if (status.models_error) {
    items.push({
      tone: "danger",
      title: "Katalog model gagal dimuat",
      detail: status.models_error,
      to: "/providers",
    });
  }
  const expired = (accounts ?? []).some(
    (a) =>
      a.access_token_expires_at &&
      new Date(a.access_token_expires_at).getTime() <= Date.now(),
  );
  const broken = (accounts ?? []).some((a) => isUnusableStatus(a.status));
  if (expired || broken) {
    items.push({
      tone: "warning",
      title: expired
        ? "Ada token akun kedaluwarsa"
        : "Ada akun yang tidak bisa dipakai",
      detail: expired
        ? "Login ulang provider terkait belum tersedia di panel; akun itu perlu diperbarui di luar panel."
        : "Periksa status akun di halaman provider terkait.",
      to: "/providers",
    });
  }
  if (status.usage_db === false) {
    items.push({
      tone: "warning",
      title: "Usage DB nonaktif",
      detail: "Biaya dan budget tenant tidak tercatat selama mode ini aktif.",
    });
  }
  if (status.keys_db === false) {
    items.push({
      tone: "warning",
      title: "Keys DB nonaktif",
      detail: "API key tenant tidak tersedia di server ini.",
      to: "/keys",
    });
  }
  return items;
}

/**
 * Server identity strip: version and uptime first, the listener and
 * capacity numbers as quiet facts, and the readiness strip below it.
 * Sticky-free, it is the top of the page and the index anchor.
 */
export default function SettingsIdentity({
  status,
  pending,
  accounts,
}: {
  status: AdminStatus | undefined;
  pending: boolean;
  accounts: ProviderQuota["accounts"];
}) {
  const readiness = readinessItems(status, accounts);
  const listen = status?.listen_addr ?? status?.listen ?? "";
  const capacity = [
    { label: "Providers", value: status?.providers },
    { label: "Akun", value: status?.accounts },
    { label: "Model tampil", value: status?.models },
    { label: "Combo", value: status?.combos },
  ];
  return (
    <section
      id="identitas"
      aria-label="Identitas server"
      className="scroll-mt-20 rounded-xl border border-border bg-surface px-4 py-4 sm:px-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-faint">Server berjalan</p>
          <p className="mt-1 flex items-baseline gap-2 text-[17px] leading-6 font-semibold tracking-tight text-ink">
            SeavxRouter
            {pending ? (
              <Skeleton className="h-4 w-16" />
            ) : (
              <span className="font-mono text-[12.5px] font-medium text-muted">
                {status?.version ?? "—"}
              </span>
            )}
          </p>
          <p className="mt-0.5 text-[12.5px] text-muted">
            {pending ? "Memuat status server…" : `Uptime ${fmtUptime(status?.uptime_seconds)}`}
          </p>
        </div>

        {readiness.length === 0 ? (
          !pending && status ? (
            <span className="inline-flex items-center gap-1.5 text-[12px] text-muted">
              <StatusDot tone="success" />
              Tidak ada masalah yang perlu ditindak
            </span>
          ) : null
        ) : (
          <ul className="w-full space-y-1.5 sm:w-auto sm:max-w-md">
            {readiness.map((item) => (
              <li key={item.title}>
                {item.to ? (
                  <Link
                    to={item.to}
                    className="flex items-start gap-2 rounded-md text-[12.5px] focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                  >
                    <StatusDot tone={item.tone} />
                    <span className="min-w-0">
                      <span className="font-medium text-ink">{item.title}</span>
                      <span className="block text-[12px] text-muted">{item.detail}</span>
                    </span>
                  </Link>
                ) : (
                  <span className="flex items-start gap-2 text-[12.5px]">
                    <StatusDot tone={item.tone} />
                    <span className="min-w-0">
                      <span className="font-medium text-ink">{item.title}</span>
                      <span className="block text-[12px] text-muted">{item.detail}</span>
                    </span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-3 sm:grid-cols-3 lg:grid-cols-5">
        <Fact label="Listen" pending={pending} width="w-28">
          {listen ? <CopyValue value={listen} label="listen address" /> : "—"}
        </Fact>
        {capacity.map((c) => (
          <Fact key={c.label} label={c.label} pending={pending} width="w-8">
            <span className="tabular-nums">{fmtNum(c.value)}</span>
          </Fact>
        ))}
      </dl>

      {!pending && status && (
        <p className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border pt-3 text-[12px] text-muted">
          <span>Commit</span>
          {status.commit ? (
            <CopyValue value={status.commit.slice(0, 7)} label="commit" className="text-muted" />
          ) : (
            <span className="font-mono">—</span>
          )}
          <span className="text-faint">·</span>
          <span>Master key</span>
          <Badge tone={status.auth_enabled ? "success" : "warning"}>
            {status.auth_enabled ? "aktif" : "nonaktif"}
          </Badge>
        </p>
      )}
    </section>
  );
}
