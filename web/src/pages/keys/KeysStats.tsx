import type { ReactNode } from "react";
import type { TenantKey } from "@/lib/apiTypes";
import { Stat, fmtNum, fmtUsd } from "@/components/ui";
import StatSkeleton from "@/components/skeletons/shared/StatSkeleton";
import { keyLimit, usageForKey, type KeyUsageMap } from "./keyUsage";

/**
 * Month-to-date summary above the key table: how many keys are active, the
 * tenant spend for the month and how many keys sit near a limit. All three
 * read the unfiltered key list and the full usage map, so search, status
 * filter and pagination never move them.
 */
export default function KeysStats({
  keys,
  usageByKey,
  usagePending,
  usageUnavailable,
}: {
  keys: TenantKey[];
  usageByKey: KeyUsageMap;
  usagePending: boolean;
  usageUnavailable: boolean;
}): ReactNode {
  const activeCount = keys.filter((k) => !k.revoked_at).length;
  const revokedCount = keys.length - activeCount;

  // Spend covers every key with usage this month, revoked ones included: the
  // number answers "what did this tenant spend", not "what can it still use".
  let totalCost = 0;
  let totalTokens = 0;
  let nearLimit = 0;
  let overLimit = 0;
  for (const key of keys) {
    const usage = usageForKey(usageByKey, key.name);
    if (usage) {
      totalCost += usage.cost_usd;
      totalTokens += usage.total_tokens;
    }
    const { pct } = keyLimit(key, usage);
    if (pct === undefined) continue;
    if (pct >= 75) nearLimit++;
    if (pct >= 90) overLimit++;
  }

  let spendCard: ReactNode;
  if (usagePending) {
    spendCard = <StatSkeleton />;
  } else if (usageUnavailable) {
    spendCard = (
      <Stat label="Spend bulan ini" value="—" hint="Usage tidak tersedia" />
    );
  } else {
    spendCard = (
      <Stat
        label="Spend bulan ini"
        value={fmtUsd(totalCost)}
        hint={`${fmtNum(totalTokens)} token`}
      />
    );
  }

  let limitCard: ReactNode;
  if (usagePending) {
    limitCard = <StatSkeleton />;
  } else if (usageUnavailable) {
    limitCard = (
      <Stat label="Key ≥75% limit" value="—" hint="Usage tidak tersedia" />
    );
  } else {
    limitCard = (
      <Stat
        label="Key ≥75% limit"
        value={fmtNum(nearLimit)}
        hint={`${fmtNum(overLimit)} di antaranya ≥90%`}
      />
    );
  }

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <Stat
        label="Total key"
        value={`${fmtNum(activeCount)} dari ${fmtNum(keys.length)}`}
        hint={`${fmtNum(revokedCount)} revoked`}
      />
      {spendCard}
      {limitCard}
    </div>
  );
}
