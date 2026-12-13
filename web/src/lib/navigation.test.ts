import { describe, expect, it } from "vitest";
import { NAV_GROUPS, pageTitleFor } from "./navigation";

describe("pageTitleFor", () => {
  it("maps a route and its sub-routes to the menu label", () => {
    expect(pageTitleFor("/providers")).toBe("Providers");
    expect(pageTitleFor("/providers/codex")).toBe("Providers");
    expect(pageTitleFor("/logs/req_123")).toBe("Logs");
    expect(pageTitleFor("/keys")).toBe("API Keys");
  });

  it("falls back to the dashboard title for the root and unknown paths", () => {
    expect(pageTitleFor("/")).toBe("Dashboard");
    expect(pageTitleFor("/tidak-ada")).toBe("Dashboard");
  });
});

describe("NAV_GROUPS", () => {
  it("has unique paths and one dashboard entry", () => {
    const paths = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.to));
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths.filter((p) => p === "/")).toHaveLength(1);
  });
});
