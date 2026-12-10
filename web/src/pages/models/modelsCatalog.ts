import type { AdminModel } from "@/lib/apiTypes";

export interface ProviderGroup {
  /** Raw provider id (`owned_by`); empty string for models without one. */
  provider: string;
  models: AdminModel[];
  hiddenCount: number;
}

/**
 * Group catalog models by provider for the dense catalog view. Groups with
 * visible models come first (alphabetical), then fully hidden groups, then
 * the provider-less group. Inside a group, visible models sort before hidden
 * ones and each block sorts by id, so a hide/unhide keeps the row you just
 * touched near the top instead of burying it.
 */
export function groupModelsByProvider(
  models: readonly AdminModel[],
): ProviderGroup[] {
  const byProvider = new Map<string, AdminModel[]>();
  for (const m of models) {
    const key = m.owned_by ?? "";
    const bucket = byProvider.get(key);
    if (bucket) bucket.push(m);
    else byProvider.set(key, [m]);
  }

  const groups: ProviderGroup[] = [];
  for (const [provider, bucket] of byProvider) {
    const sorted = [...bucket].sort((a, b) => {
      const hiddenDiff = Number(!!a.hidden) - Number(!!b.hidden);
      if (hiddenDiff !== 0) return hiddenDiff;
      return a.id.localeCompare(b.id);
    });
    groups.push({
      provider,
      models: sorted,
      hiddenCount: sorted.filter((m) => m.hidden).length,
    });
  }

  return groups.sort((a, b) => {
    const aAllHidden = a.hiddenCount === a.models.length;
    const bAllHidden = b.hiddenCount === b.models.length;
    if (aAllHidden !== bAllHidden) return aAllHidden ? 1 : -1;
    if (a.provider === "") return 1;
    if (b.provider === "") return -1;
    return a.provider.localeCompare(b.provider);
  });
}

export interface ModelStatusCounts {
  all: number;
  visible: number;
  hidden: number;
  custom: number;
}

/**
 * Counts behind the status chips, computed from the rows the other filters
 * (search + provider) allow, so each chip shows how many rows it would leave.
 */
export function countModelStatuses(
  models: readonly AdminModel[],
): ModelStatusCounts {
  const counts: ModelStatusCounts = {
    all: models.length,
    visible: 0,
    hidden: 0,
    custom: 0,
  };
  for (const m of models) {
    if (m.hidden) counts.hidden += 1;
    else counts.visible += 1;
    if (m.custom) counts.custom += 1;
  }
  return counts;
}
