import type { UsageTotals } from "@/lib/apiTypes";
import {
  AnimatedNumber,
  Stat,
  fmtCompact,
  fmtUsd,
} from "@/components/ui";
import UsageStatsSkeleton from "@/components/skeletons/usage/UsageStatsSkeleton";
import {
  averageCostPerRequest,
  cacheHitPercent,
  fmtPercent1,
  tokenParts,
} from "./usageMetrics";

/** Four KPI cards derived from the /v1/usage totals of the active range. */
export default function UsageStats({
  totals,
  pending,
}: {
  totals?: UsageTotals;
  pending: boolean;
}) {
  if (pending) {
    return <UsageStatsSkeleton />;
  }

  const tokens = tokenParts(totals);
  const totalInput = tokens.input + tokens.cache;
  const avgCost = averageCostPerRequest(totals?.cost_usd, totals?.requests);
  const cacheHit = cacheHitPercent(totals);
  const tokenHint = [
    `${fmtCompact(tokens.input)} input`,
    `${fmtCompact(tokens.cache)} cache`,
    `${fmtCompact(tokens.output)} output`,
    ...(tokens.thinking > 0 ? [`${fmtCompact(tokens.thinking)} thinking`] : []),
  ].join(" · ");

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Stat
        label="Total requests"
        value={<AnimatedNumber value={totals?.requests} />}
      />
      <Stat
        label="Total tokens"
        value={
          <AnimatedNumber
            value={totals ? tokens.total : undefined}
            format={fmtCompact}
          />
        }
        hint={totals ? tokenHint : undefined}
      />
      <Stat
        label="Total cost"
        value={<AnimatedNumber value={totals?.cost_usd} format={fmtUsd} />}
        hint={
          avgCost === undefined
            ? totals
              ? "No requests yet"
              : undefined
            : `Average ${avgCost > 0 && avgCost < 0.01 ? `$${avgCost.toFixed(4)}` : fmtUsd(avgCost)} / request`
        }
      />
      <Stat
        label="Cache hit"
        value={
          <AnimatedNumber
            value={totals ? cacheHit : undefined}
            format={fmtPercent1}
          />
        }
        hint={
          totals
            ? `${fmtCompact(tokens.cache)} cached tokens of ${fmtCompact(totalInput)} input`
            : undefined
        }
      />
    </div>
  );
}
