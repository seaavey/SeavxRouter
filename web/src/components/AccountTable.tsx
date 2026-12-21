import { Fragment, useState } from "react";
import { ChevronDown, Trash2 } from "lucide-react";
import type { AccountQuota } from "@/lib/apiTypes";
import {
  hottestWindow,
  remainingTone,
  TONE_BG,
  usedPercent,
} from "@/lib/accountFormatters";
import { accountIdentity, sortedAccountsByUsage } from "@/lib/providers";
import useCollapsible from "@/hooks/useCollapsible";
import {
  CollapsibleRegion,
  EmptyState,
  Progress,
  fmtClock,
  fmtNum,
  fmtTime,
} from "./ui";
import AccountTableSkeleton from "@/components/skeletons/accounts/AccountTableSkeleton";
import AccountDetail from "./AccountDetail";
import { StatusText } from "./AccountRow";

/** Jumlah akun yang tampil di tabel sebelum "Tampilkan semua" ditekan. */
const TABLE_PREVIEW = 10;

/**
 * Tabel akun untuk halaman detail provider: satu baris per akun berisi
 * ringkasan yang dibandingkan antar-akun (identitas, status, window
 * terpanas, reset terpanas), terurut dari yang paling bisa dipakai
 * (`sortedAccountsByUsage`). Barisnya bisa dibuka untuk melihat detail
 * lengkap akun itu (`AccountDetail`) — semua window, tier, ID, dst.
 * Sepuluh baris pertama tampil; sisanya di balik "Tampilkan semua".
 */
export default function AccountTable({
  accounts,
  pending = false,
  onDeleteAccount,
}: {
  accounts: AccountQuota[];
  /** Kuota masih dimuat: tampilkan baris akun tiruan, bukan empty state. */
  pending?: boolean;
  /** Bila diisi, tiap baris menampilkan tombol hapus akun. */
  onDeleteAccount?: (account: AccountQuota) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  if (pending && accounts.length === 0) {
    return (
      <div role="status">
        <span className="sr-only">Loading accounts…</span>
        <AccountTableSkeleton />
      </div>
    );
  }
  if (accounts.length === 0) {
    return (
      <div className="px-4 py-3.5">
        <EmptyState
          title="No accounts detected"
          hint="This provider hasn't reported any accounts yet. Add a provider with its API key from the Providers page, and its accounts will appear here."
        />
      </div>
    );
  }

  const sorted = sortedAccountsByUsage(accounts);
  const hidden = sorted.length - TABLE_PREVIEW;
  const shown = showAll ? sorted : sorted.slice(0, TABLE_PREVIEW);

  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-border text-[11px] tracking-wide text-faint uppercase">
              <th
                scope="col"
                className="px-3 py-1.5 font-medium sm:w-[240px] sm:px-4"
              >
                Account
              </th>
              <th
                scope="col"
                className="w-[88px] px-3 py-1.5 font-medium sm:w-[140px] sm:px-4"
              >
                Status
              </th>
              <th
                scope="col"
                className="hidden px-4 py-1.5 font-medium sm:table-cell"
              >
                Used
              </th>
              <th
                scope="col"
                className="hidden w-[90px] px-4 py-1.5 text-right font-medium sm:table-cell"
              >
                Reset
              </th>
              <th scope="col" className="w-[40px] px-2 py-1.5">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {shown.map((a, i) => {
              const key = `${a.id ?? a.email ?? a.account_id ?? a.label ?? "akun"}-${i}`;
              return (
                <AccountTableRow
                  key={key}
                  account={a}
                  isOpen={expanded.has(key)}
                  onToggle={() => toggle(key)}
                  onDelete={onDeleteAccount}
                />
              );
            })}
          </tbody>
        </table>
      </div>
      {hidden > 0 && (
        <div className="flex items-center justify-between gap-2 border-t border-border px-4 py-2.5">
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            aria-expanded={showAll}
            className="text-[12px] font-medium text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            {showAll
              ? "Show fewer"
              : `Show all ${fmtNum(sorted.length)} accounts`}
          </button>
          <span className="text-[11px] text-faint tabular-nums">
            {showAll
              ? `${fmtNum(sorted.length)} accounts`
              : `${TABLE_PREVIEW} of ${fmtNum(sorted.length)}`}
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * One summary row in `AccountTable` plus its expandable detail row. The
 * detail opens/closes with CollapsibleRegion (height + fade); it stays
 * mounted during the exit animation via useCollapsible.
 */
function AccountTableRow({
  account: a,
  isOpen,
  onToggle,
  onDelete,
}: {
  account: AccountQuota;
  isOpen: boolean;
  onToggle: () => void;
  onDelete?: (account: AccountQuota) => void;
}) {
  const region = useCollapsible(isOpen);
  const identity = accountIdentity(a);
  // The server needs some identity to target the stored account; rows from
  // an older server may carry none, so no delete button is offered then.
  const deletable = Boolean(a.id || a.email || a.account_id);
  const hot = hottestWindow(a);
  const used = hot ? usedPercent(hot) : undefined;
  const label = hot ? hot.group || hot.name || "Quota" : "Quota";
  const tone = remainingTone(used === undefined ? undefined : 100 - used);
  const windowCount = a.windows?.length ?? 0;

  return (
    <Fragment>
      <tr className="hover:bg-surface-2/60">
        <td className="max-w-[160px] px-3 py-1.5 sm:max-w-[200px] sm:px-4">
          <span
            className={`block truncate text-[13px] leading-5 font-medium text-ink ${
              a.email ? "" : "font-mono text-[12px]"
            }`}
            title={identity}
          >
            {identity}
          </span>
        </td>
        <td className="px-3 py-1.5 whitespace-nowrap sm:px-4">
          <StatusText status={a.status} />
        </td>
        <td className="hidden px-4 py-1.5 sm:table-cell">
          <div
            className="flex min-w-[120px] items-center gap-2.5 sm:min-w-[170px]"
            title={
              hot
                ? `${label} used${hot.resets_at ? ` · reset ${fmtTime(hot.resets_at)}` : ""}`
                : "No quota window"
            }
          >
            <Progress
              value={used}
              aria-label={`${label} used`}
              className="min-w-[72px] flex-1"
              indicatorClassName={tone ? TONE_BG[tone] : "bg-faint"}
            />
            <span className="w-[52px] shrink-0 text-right text-[11.5px] font-medium whitespace-nowrap tabular-nums text-ink">
              {used === undefined ? "—" : `${Math.round(used)}%`}
            </span>
            {windowCount > 1 && (
              <span
                className="shrink-0 text-[11px] text-faint tabular-nums"
                title="This account has other quota windows; open the details to see them all"
              >
                +{windowCount - 1}
              </span>
            )}
          </div>
        </td>
        <td
          className="hidden px-4 py-1.5 text-right text-[11.5px] whitespace-nowrap text-muted tabular-nums sm:table-cell"
          title={hot?.resets_at ? `Reset ${fmtTime(hot.resets_at)}` : undefined}
        >
          {hot?.resets_at ? fmtClock(hot.resets_at) : "—"}
        </td>
        <td className="px-2 py-1.5 text-right">
          <div className="inline-flex items-center gap-1">
            {onDelete && deletable && (
              <button
                type="button"
                onClick={() => onDelete(a)}
                aria-label={`Delete account ${identity}`}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-danger-soft hover:text-danger focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
              >
                <Trash2 size={13} aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={onToggle}
              aria-expanded={isOpen}
              aria-label={`${isOpen ? "Close" : "Open"} details for ${identity}`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            >
              <ChevronDown
                size={13}
                aria-hidden="true"
                className="transition-transform duration-250 ease-out"
                style={{
                  transform: isOpen ? "rotate(180deg)" : "rotate(0deg)",
                }}
              />
            </button>
          </div>
        </td>
      </tr>
      {region.mounted && (
        <tr>
          <td colSpan={5} className="p-0">
            <CollapsibleRegion visible={region.visible}>
              <div className="bg-surface-2/40 px-4 py-3">
                <AccountDetail account={a} />
              </div>
            </CollapsibleRegion>
          </td>
        </tr>
      )}
    </Fragment>
  );
}
