import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import useNewIds from "./useNewIds";

describe("useNewIds", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not flag the ids present on the first render", () => {
    const { result } = renderHook(() => useNewIds(["a", "b"]));
    expect([...result.current]).toEqual([]);
  });

  it("flags only the ids that appear later", () => {
    const { result, rerender } = renderHook(
      ({ ids }) => useNewIds(ids),
      { initialProps: { ids: ["a"] } },
    );
    rerender({ ids: ["b", "a"] });
    expect([...result.current]).toEqual(["b"]);
  });

  it("drops the flag after the hold window so the animation runs once", () => {
    const { result, rerender } = renderHook(
      ({ ids }) => useNewIds(ids, 1000),
      { initialProps: { ids: ["a"] } },
    );
    rerender({ ids: ["b", "a"] });
    expect(result.current.has("b")).toBe(true);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current.has("b")).toBe(false);
  });
});
