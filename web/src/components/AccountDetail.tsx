import type { AccountQuota } from "@/lib/apiTypes";
import { remainingTone, TONE_BG, usedPercent } from "@/lib/accountFormatters";
import { Progress, fmtClock, fmtTime } from "./ui";

/** Satu pasangan label–nilai kecil di dalam baris akun. */
function Meta({
  label,
  value,
  mono,
  title,
}: {
  label: string;
  value: string;
  mono?: boolean;
  title?: string;
}) {
  return (
    <div className="flex min-w-0 items-baseline gap-1.5 text-[11.5px] leading-4">
      <dt className="shrink-0 text-faint">{label}</dt>
      <dd
        className={`min-w-0 truncate text-ink ${mono ? "font-mono text-[11px]" : ""}`}
        title={title ?? value}
      >
        {value}
      </dd>
    </div>
  );
}

/**
 * Isi lengkap satu akun tanpa judul identitas/status: metadata (tier,
 * consumer, token, ID, limited sejak), bar semua window kuota, dan catatan
 * limited tanpa window. Dipakai `AccountRow` apa adanya, dan sebagai isi
 * baris expand di `AccountTable` — di sana identitas/status sudah tampil di
 * baris ringkasannya, jadi tidak diulang.
 */
export default function AccountDetail({ account }: { account: AccountQuota }) {
  const windows = account.windows ?? [];
  const showAccountId = Boolean(account.email && account.account_id);
  const limited = (account.status ?? "").toLowerCase() === "limited";

  const meta = [
    account.tier ? { label: "Tier", value: account.tier } : null,
    account.project_id
      ? { label: "Consumer", value: account.project_id, mono: true }
      : null,
    account.access_token_expires_at
      ? {
          label: "Token",
          value: `until ${fmtTime(account.access_token_expires_at)}`,
        }
      : null,
    showAccountId
      ? { label: "ID", value: account.account_id as string, mono: true }
      : null,
    account.limited_since
      ? { label: "Limited since", value: fmtTime(account.limited_since) }
      : null,
  ].filter((m): m is NonNullable<typeof m> => m !== null);

  return (
    <>
      {meta.length > 0 && (
        <dl className="mt-1.5 grid grid-cols-1 gap-x-5 gap-y-0.5 sm:grid-cols-2">
          {meta.map((m) => (
            <Meta key={m.label} label={m.label} value={m.value} mono={m.mono} />
          ))}
        </dl>
      )}

      {windows.length > 0 && (
        <ul className="mt-2.5 space-y-1.5">
          {windows.map((w, i) => {
            const used = usedPercent(w);
            const pct =
              used === undefined ? "—" : `${Math.round(used)}% used`;
            const remaining = used === undefined ? undefined : 100 - used;
            const tone = remainingTone(remaining);
            const label = w.group || w.name || "Quota";
            return (
              <li key={`${label}-${i}`} className="flex items-center gap-2.5">
                <span
                  className="w-[92px] shrink-0 truncate text-[11.5px] text-muted sm:w-[104px]"
                  title={label}
                >
                  {label}
                </span>
                <Progress
                  value={used}
                  aria-label={`${label} used`}
                  className="min-w-0 flex-1"
                  indicatorClassName={tone ? TONE_BG[tone] : "bg-faint"}
                />
                <span className="w-[52px] shrink-0 text-right text-[11.5px] font-medium whitespace-nowrap tabular-nums text-ink">
                  {pct}
                </span>
                {w.resets_at && (
                  <span
                    className="hidden w-[88px] shrink-0 truncate text-right text-[11px] text-faint sm:block"
                    title={`Reset ${fmtTime(w.resets_at)}`}
                  >
                    {fmtClock(w.resets_at)}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {limited && windows.length === 0 && (
        <p className="mt-1.5 text-[11.5px] text-muted">
          Quota exhausted; this account won't be used until the next window.
        </p>
      )}
    </>
  );
}
