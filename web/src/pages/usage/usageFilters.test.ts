import { describe, expect, it } from "vitest";
import {
  DEFAULT_USAGE_GROUP_BY,
  DEFAULT_USAGE_RANGE,
  parseUsageSearch,
  withUsageSearchPatch,
} from "./usageFilters";

describe("parseUsageSearch", () => {
  it("keeps valid non-default values and unrelated params", () => {
    expect(
      parseUsageSearch({ range: "30d", groupBy: "model", tab: "cost" }),
    ).toEqual({ range: "30d", groupBy: "model", tab: "cost" });
  });

  it("drops defaults and invalid values", () => {
    expect(
      parseUsageSearch({
        range: DEFAULT_USAGE_RANGE,
        groupBy: DEFAULT_USAGE_GROUP_BY,
      }),
    ).toEqual({});
    expect(parseUsageSearch({ range: "1h", groupBy: "account" })).toEqual({});
    expect(parseUsageSearch({ range: 7, groupBy: null })).toEqual({});
  });

  it("accepts all-time and every supported grouping", () => {
    expect(parseUsageSearch({ range: "all", groupBy: "hour" })).toEqual({
      range: "all",
      groupBy: "hour",
    });
  });
});

describe("withUsageSearchPatch", () => {
  const current = parseUsageSearch({ range: "24h", groupBy: "model" });

  it("changes one dimension without resetting the other", () => {
    expect(withUsageSearchPatch(current, { range: "30d" })).toEqual({
      range: "30d",
      groupBy: "model",
    });
    expect(withUsageSearchPatch(current, { groupBy: "endpoint" })).toEqual({
      range: "24h",
      groupBy: "endpoint",
    });
  });

  it("removes a key when patched back to its default", () => {
    expect(
      withUsageSearchPatch(current, { range: DEFAULT_USAGE_RANGE }),
    ).toEqual({ groupBy: "model" });
    expect(
      withUsageSearchPatch(current, { groupBy: DEFAULT_USAGE_GROUP_BY }),
    ).toEqual({ range: "24h" });
  });

  it("removes a key patched with undefined", () => {
    expect(withUsageSearchPatch(current, { range: undefined })).toEqual({
      groupBy: "model",
    });
  });

  it("keeps unrelated search params", () => {
    expect(withUsageSearchPatch({ tab: "tokens" }, { range: "7d" })).toEqual({
      tab: "tokens",
    });
  });
});
