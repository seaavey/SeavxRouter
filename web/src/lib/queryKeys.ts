// Central registry of React Query cache keys.
//
// Every query option and every invalidation reads its key from here, so a
// renamed or mistyped key can no longer silently stop an invalidation from
// matching (the old failure mode: a literal ["admin-models"] in one file and
// ["admin-model"] in another, with no error anywhere).
//
// Keys are plain arrays on purpose: TanStack matches a query by array prefix.
// Parameterized families therefore take optional arguments: calling with no
// argument returns the family prefix (`qk.logStats()` -> ["log-stats"]),
// calling with parameters returns the exact key (`qk.logStats(p)` ->
// ["log-stats", p]). Invalidations that target a whole family call the
// function bare; invalidations that target one entry pass the same values as
// the query.
export const qk = {
  probe: ["probe"] as const,
  adminAuthInfo: ["admin-auth-info"] as const,
  adminStatus: ["admin-status"] as const,
  adminProviders: ["admin-providers"] as const,
  adminModels: ["admin-models"] as const,
  adminCombos: ["admin-combos"] as const,
  adminAudit: (limit?: number) =>
    limit === undefined ? (["admin-audit"] as const) : (["admin-audit", limit] as const),
  models: ["models"] as const,
  quota: ["quota"] as const,
  compression: ["compression"] as const,
  keys: ["keys"] as const,
  usage: (range?: string) =>
    range === undefined ? (["usage"] as const) : (["usage", range] as const),
  usageByProvider: (range?: string) =>
    range === undefined
      ? (["usage-by-provider"] as const)
      : (["usage-by-provider", range] as const),
  usageByModel: (range: string) => ["usage-by-model", range] as const,
  usageBuckets: (provider: string, range: string, granularity: string) =>
    ["usage-buckets", provider, range, granularity] as const,
  usageAllTime: (provider: string) => ["usage-all-time", provider] as const,
  usageGrouped: (groupBy?: string, range?: string) =>
    groupBy === undefined
      ? (["usage-grouped"] as const)
      : (["usage-grouped", groupBy, range] as const),
  usageByUserMonth: ["usage-by-user-month"] as const,
  logs: (limit?: number, offset?: number) =>
    limit === undefined ? (["logs"] as const) : (["logs", limit, offset] as const),
  logsRecent: ["logs-recent"] as const,
  logStats: (params?: object) =>
    params === undefined ? (["log-stats"] as const) : (["log-stats", params] as const),
  logHistory: (params?: object) =>
    params === undefined ? (["log-history"] as const) : (["log-history", params] as const),
  logBuckets: (params?: object) =>
    params === undefined ? (["log-buckets"] as const) : (["log-buckets", params] as const),
  logDetail: (id: string | null) => ["log", id] as const,
} as const;
