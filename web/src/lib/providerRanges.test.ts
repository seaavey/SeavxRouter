import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UsageGroup } from "./apiTypes";
import {
  dailyPoints,
  hourlyPoints,
  utcDayToLocalKey,
  utcHourToLocalKey,
} from "./providerRanges";

function row(key: string, requests: number, totalTokens = 0): UsageGroup {
  return {
    key,
    requests,
    prompt_tokens: 0,
    completion_tokens: 0,
    thinking_tokens: 0,
    cached_tokens: 0,
    total_tokens: totalTokens,
    cost_usd: 0,
  };
}

describe("providerRanges timezone mapping", () => {
  // WIB (UTC+7), no DST: the timezone this admin runs in.
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T13:30:00+07:00"));
    process.env.TZ = "Asia/Jakarta";
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.TZ;
  });

  it("memetakan jam UTC ke jam lokal", () => {
    expect(utcHourToLocalKey("2026-12-10T05")).toBe("2026-12-10T12");
    // 20:00 UTC = 03:00 WIB hari berikutnya.
    expect(utcHourToLocalKey("2026-12-09T20")).toBe("2026-12-10T03");
  });

  it("memetakan hari UTC ke hari lokal", () => {
    expect(utcDayToLocalKey("2026-12-09")).toBe("2026-12-09");
    // Tengah malam UTC = 07:00 lokal, subuh UTC sudah masuk hari lokal sebelumnya.
    expect(utcDayToLocalKey("2026-12-10")).toBe("2026-12-10");
  });

  it("menggambar 24 bucket jam dengan nilai per jam lokal", () => {
    const points = hourlyPoints(
      [row("2026-12-10T05", 10), row("2026-12-10T06", 5)],
      24,
      (r) => r.requests,
    );
    expect(points).toHaveLength(24);
    expect(points[23].key).toBe("2026-12-10T13");
    // 05 UTC = 12 WIB, 06 UTC = 13 WIB.
    const byKey = new Map(points.map((p) => [p.key, p.value]));
    expect(byKey.get("2026-12-10T12")).toBe(10);
    expect(byKey.get("2026-12-10T13")).toBe(5);
    expect(byKey.get("2026-12-10T11")).toBeNull();
  });

  it("menggabungkan baris UTC yang jatuh di bucket lokal yang sama", () => {
    const points = hourlyPoints(
      [row("2026-12-09T20", 3), row("2026-12-09T20", 4)],
      24,
      (r) => r.requests,
    );
    const hit = points.find((p) => p.key === "2026-12-10T03");
    expect(hit?.value).toBe(7);
  });

  it("mengisi breakdown tooltip dan menjumlahkan semua field saat merge", () => {
    const a = {
      ...row("2026-12-10T05", 1, 10),
      prompt_tokens: 6,
      cached_tokens: 2,
      completion_tokens: 4,
    };
    const b = {
      ...row("2026-12-10T05", 1, 5),
      prompt_tokens: 3,
      cached_tokens: 1,
      completion_tokens: 2,
    };
    const points = hourlyPoints(
      [a, b],
      24,
      (r) => r.total_tokens,
      (r) => [
        { label: "Input", value: String(r.prompt_tokens - r.cached_tokens) },
        { label: "Cache", value: String(r.cached_tokens) },
        { label: "Output", value: String(r.completion_tokens) },
      ],
    );
    const hit = points.find((p) => p.key === "2026-12-10T12");
    expect(hit?.value).toBe(15);
    expect(hit?.breakdown).toEqual([
      { label: "Input", value: "6" },
      { label: "Cache", value: "3" },
      { label: "Output", value: "6" },
    ]);
  });

  it("tidak memberi breakdown pada bucket kosong", () => {
    const points = hourlyPoints(
      [row("2026-12-10T05", 1, 10)],
      24,
      (r) => r.total_tokens,
      () => [{ label: "Input", value: "1" }],
    );
    expect(
      points.find((p) => p.key === "2026-12-10T11")?.breakdown,
    ).toBeUndefined();
  });

  it("menggambar titik harian dengan key hari lokal", () => {
    const points = dailyPoints(
      [row("2026-12-09", 2), row("2026-12-10", 8)],
      7,
      (r) => r.requests,
    );
    expect(points).toHaveLength(7);
    expect(points[6].key).toBe("2026-12-10");
    expect(points[6].value).toBe(8);
    expect(points[5].value).toBe(2);
    expect(points[0].value).toBeNull();
  });
});
