import { describe, expect, it } from "vitest";
import {
  accountStatusGroup,
  accountStatusLabel,
  accountStatusTone,
  isUnusableStatus,
} from "./accountStatus";

describe("accountStatusGroup", () => {
  it("classifies known statuses and treats unknown as unusable", () => {
    expect(accountStatusGroup("ready")).toBe("usable");
    expect(accountStatusGroup("ACTIVE")).toBe("usable");
    expect(accountStatusGroup("limited")).toBe("limited");
    expect(accountStatusGroup("suspended")).toBe("unusable");
    expect(accountStatusGroup("banned")).toBe("unusable");
    expect(accountStatusGroup("revoked")).toBe("unusable");
    expect(accountStatusGroup(undefined)).toBe("unusable");
    expect(accountStatusGroup("something-new")).toBe("unusable");
  });
});

describe("accountStatusTone", () => {
  it("maps usable/limited/unusable to success/warning/danger", () => {
    expect(accountStatusTone("ready")).toBe("success");
    expect(accountStatusTone("limited")).toBe("warning");
    expect(accountStatusTone("banned")).toBe("danger");
  });

  it("gives unknown or missing statuses a neutral tone", () => {
    expect(accountStatusTone("")).toBe("neutral");
    expect(accountStatusTone(undefined)).toBe("neutral");
    expect(accountStatusTone("something-new")).toBe("neutral");
  });
});

describe("accountStatusLabel", () => {
  it("normalizes to a lowercase display label", () => {
    expect(accountStatusLabel("READY")).toBe("ready");
    expect(accountStatusLabel("suspend")).toBe("suspended");
    expect(accountStatusLabel(undefined)).toBe("unknown");
  });
});

describe("isUnusableStatus", () => {
  it("is true exactly for the unusable group", () => {
    expect(isUnusableStatus("error")).toBe(true);
    expect(isUnusableStatus("limited")).toBe(false);
    expect(isUnusableStatus("ready")).toBe(false);
  });
});
