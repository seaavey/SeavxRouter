import type { AccountQuota } from "@/lib/apiTypes";
import { TONE_BG, TONE_TEXT } from "@/lib/accountFormatters";
import { accountStatusLabel, accountStatusTone } from "@/lib/accountStatus";
import cn from "@/lib/cn";
import AccountDetail from "./AccountDetail";

/** Padding baris akun. Nilai yang sama dipakai `AccountRowSkeleton` di
 * `components/skeletons/accounts/` agar baris placeholder dan baris asli
 * punya tinggi yang sama (tidak ada lonjakan layout). */
const ROW_CLS = "px-4 py-3.5";

const TONE_DOT = {
  success: TONE_BG.success,
  warning: TONE_BG.warning,
  danger: TONE_BG.danger,
  neutral: "bg-faint",
} as const;

const TONE_TEXT_CLS = {
  success: TONE_TEXT.success,
  warning: TONE_TEXT.warning,
  danger: TONE_TEXT.danger,
  neutral: "text-muted",
} as const;

export function StatusText({ status }: { status: string }) {
  const tone = accountStatusTone(status);
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-[11.5px] font-medium">
      <span aria-hidden="true" className={cn("h-1.5 w-1.5 rounded-full", TONE_DOT[tone])} />
      <span className={cn("capitalize", TONE_TEXT_CLS[tone])}>
        {accountStatusLabel(status)}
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
          className={cn(
            "min-w-0 flex-1 truncate text-[13px] leading-5 font-medium text-ink",
            !account.email && "font-mono text-[12px]",
          )}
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
