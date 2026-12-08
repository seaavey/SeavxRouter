import type { PricingEntry } from "@/lib/apiTypes";

// Mirrors the Go pricing lookup: strip a known provider prefix, fold dots
// to dashes, then longest-prefix match wins.
const PRICE_PROVIDER_PREFIXES = [
  "codex/",
  "antigravity/",
  "codebuddy/",
  "qoder/",
  "kiro/",
  "verboo/",
];

export function normalizePriceKey(id: string): string {
  return id.trim().toLowerCase().replaceAll(".", "-");
}

export function stripProviderPrefix(model: string): string {
  const m = model.trim().toLowerCase();
  for (const prefix of PRICE_PROVIDER_PREFIXES) {
    if (m.startsWith(prefix)) return m.slice(prefix.length);
  }
  return m;
}

/** Effective price for a catalog model id, or undefined when unpriced. */
export function priceForModel(
  modelId: string,
  entries: PricingEntry[],
): PricingEntry | undefined {
  const m = normalizePriceKey(stripProviderPrefix(modelId));
  let best: PricingEntry | undefined;
  for (const entry of entries) {
    const key = normalizePriceKey(entry.key);
    if (m.startsWith(key) && (!best || key.length > best.key.length)) {
      best = entry;
    }
  }
  return best;
}
