import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import useDelayedFlag from "./useDelayedFlag";

describe("useDelayedFlag", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("stays false before the delay and turns true after it", () => {
    const { result } = renderHook(() => useDelayedFlag(120));
    expect(result.current).toBe(false);
    act(() => {
      vi.advanceTimersByTime(119);
    });
    expect(result.current).toBe(false);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe(true);
  });

  it("never turns back off", () => {
    const { result } = renderHook(() => useDelayedFlag(50));
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(result.current).toBe(true);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(result.current).toBe(true);
  });
});
