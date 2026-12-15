import { Link } from "@tanstack/react-router";
import type { UsageGroup, UsageTotals } from "@/lib/apiTypes";
import {
  AnimatedNumber,
  Card,
  EmptyState,
  ErrorBox,
  GrowBar,
  fmtNum,
  fmtTime,
} from "@/components/ui";
import UsageByProviderCardSkeleton from "@/components/skeletons/dashboard/UsageByProviderCardSkeleton";

/**
 * "Usage by provider" card: horizontal request bars per provider,
 * total input/output/cache, and top models in the selected range.
 */
export default function UsageByProviderCard({
  topProviders,
  topModels,
  totals,
  inputTokens,
  start,
  pending,
  error,
  onRetry,
}: {
  topProviders: UsageGroup[];
  topModels: UsageGroup[];
  totals: UsageTotals | undefined;
  inputTokens: number | undefined;
  start: string;
  pending: boolean;
  error: unknown;
  onRetry: () => void;
}) {
  return (
    <Card
      className="flex flex-col xl:col-span-2"
      bodyClassName="flex-1"
      title="Usage by provider"
      subtitle={`Since ${fmtTime(start)} · sorted by most requests`}
      actions={
        <Link
          to="/logs"
          className="text-[12px] font-medium text-accent hover:underline"
        >
          View logs
        </Link>
      }
    >
      {pending ? (
        <UsageByProviderCardSkeleton />
      ) : error ? (
        <ErrorBox error={error} onRetry={onRetry} />
      ) : topProviders.length === 0 ? (
        <EmptyState
          className="flex h-full flex-col items-center justify-center"
          title="No usage in this range yet"
          hint="Send a request to the API, then choose a longer range or reload the page."
        />
      ) : (
        <div className="flex h-full flex-col">
          <div className="space-y-2">
            {topProviders.map((d) => {
              const max = Math.max(1, ...topProviders.map((p) => p.requests));
              return (
                <div
                  key={d.key}
                  className="flex items-center gap-3 text-[13px]"
                >
                  <span
                    className="w-36 shrink-0 truncate font-mono text-[11.5px] text-muted"
                    title={d.key}
                  >
                    {d.key}
                  </span>
                  <div className="h-4 flex-1 overflow-hidden rounded-[3px] bg-surface-2">
                    <GrowBar percent={Math.max(2, (d.requests / max) * 100)} />
                  </div>
                  <span className="w-16 shrink-0 text-right font-mono text-[11.5px] tabular-nums text-ink">
                    <AnimatedNumber value={d.requests} fromZero />
                  </span>
                </div>
              );
            })}
          </div>

          <div className="mt-auto space-y-3 border-t border-border pt-3">
            <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {[
                { label: "Total input", value: inputTokens },
                { label: "Total output", value: totals?.completion_tokens },
                { label: "Cache (part of input)", value: totals?.cached_tokens },
              ].map((t) => (
                <div
                  key={t.label}
                  className="flex items-baseline justify-between gap-2 rounded-lg bg-surface-2/50 px-3 py-2 sm:block"
                >
                  <dt className="text-[11px] text-muted">{t.label}</dt>
                  <dd className="font-mono text-[13px] font-semibold tabular-nums text-ink sm:mt-0.5">
                    <AnimatedNumber value={t.value} format={(n) => fmtNum(n)} />
                  </dd>
                </div>
              ))}
            </dl>

            {topModels.length > 0 && (
              <div>
                <p className="mb-1.5 text-[11px] font-semibold text-ink">
                  Top models
                </p>
                <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
                  {topModels.map((m) => (
                    <div
                      key={m.key}
                      className="flex items-baseline justify-between gap-2 text-[12px]"
                    >
                      <span
                        className="truncate font-mono text-[11.5px] text-muted"
                        title={m.key}
                      >
                        {m.key}
                      </span>
                      <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-ink">
                        {fmtNum(m.requests)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
