import type { AccountQuota } from "@/lib/apiTypes";
import { TONE_BG, TONE_TEXT } from "@/lib/accountFormatters";
import AccountDetail from "./AccountDetail";

/** Padding baris akun. Nilai yang sama dipakai `AccountRowSkeleton` di
 * `components/skeletons/accounts/` agar baris placeholder dan baris asli
 * punya tinggi yang sama (tidak ada lonjakan layout). */
const ROW_CLS = "px-4 py-3.5";

export function StatusText({ status }: { status: string }) {
  const s = (status || "").toLowerCase();
  const tone =
    s === "ready" || s === "ok" || s === "active"
      ? "success"
      : s === "limited"
        ? "warning"
        : s === "error" ||
            s === "revoked" ||
            s === "expired" ||
            s === "suspended" ||
            s === "suspend" ||
            s === "banned" ||
            s === "disabled" ||
            s === "invalid"
          ? "danger"
          : "muted";
  const label = status || "unknown";
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-[11.5px] font-medium">
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 rounded-full ${tone === "muted" ? "bg-faint" : TONE_BG[tone]}`}
      />
      <span
        className={`capitalize ${tone === "muted" ? "text-muted" : TONE_TEXT[tone]}`}
      >
        {label}
      </span>
    </span>
  );
}

/**
 * Satu akun provider. Identitas + status di baris pertama, metadata dalam
 * grid rapat, lalu satu bar kuota per window. Semua nilai panjang dipotong
 * dengan ellipsis dan `title` penuh, tidak pernah mendorong layout.
 */
export function AccountRow({
  account,
  compact = false,
}: {
  account: AccountQuota;
  compact?: boolean;
}) {
  const identity =
    account.email || account.account_id || "Akun tanpa identitas";

  return (
    <li className={compact ? "py-2.5" : ROW_CLS}>
      <div className="flex items-baseline justify-between gap-4">
        <p
          className={`min-w-0 flex-1 truncate text-[13px] leading-5 font-medium text-ink ${
            account.email ? "" : "font-mono text-[12px]"
          }`}
          title={identity}
        >
          {identity}
        </p>
        <StatusText status={account.status} />
      </div>

      <AccountDetail account={account} />
    </li>
  );
}
