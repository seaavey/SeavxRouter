import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import usePresence from "./usePresence";

describe("usePresence", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("stays hidden when busy ends before the delay", () => {
    const { result, rerender } = renderHook(
      ({ busy }) => usePresence(busy, { delayMs: 120 }),
      { initialProps: { busy: true } },
    );

    act(() => {
      vi.advanceTimersByTime(80);
    });
    expect(result.current).toBe(false);

    rerender({ busy: false });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(result.current).toBe(false);
  });

  it("shows after the delay while busy is held", () => {
    const { result } = renderHook(() =>
      usePresence(true, { delayMs: 120 }),
    );

    act(() => {
      vi.advanceTimersByTime(119);
    });
    expect(result.current).toBe(false);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe(true);
  });

  it("keeps the skeleton up for the minimum duration once shown", () => {
    const { result, rerender } = renderHook(
      ({ busy }) => usePresence(busy, { delayMs: 120, minMs: 300 }),
      { initialProps: { busy: true } },
    );

    act(() => {
      vi.advanceTimersByTime(120);
    });
    expect(result.current).toBe(true);

    // Data arrives 40ms after the skeleton painted: it must not vanish yet.
    rerender({ busy: false });
    act(() => {
      vi.advanceTimersByTime(40);
    });
    expect(result.current).toBe(true);

    act(() => {
      vi.advanceTimersByTime(260);
    });
    expect(result.current).toBe(false);
  });

  it("clears immediately when busy ends after the minimum duration", () => {
    const { result, rerender } = renderHook(
      ({ busy }) => usePresence(busy, { delayMs: 120, minMs: 300 }),
      { initialProps: { busy: true } },
    );

    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(result.current).toBe(true);

    rerender({ busy: false });
    expect(result.current).toBe(false);
  });

  it("keeps the skeleton when busy starts again during the minimum window", () => {
    const { result, rerender } = renderHook(
      ({ busy }) => usePresence(busy, { delayMs: 120, minMs: 300 }),
      { initialProps: { busy: true } },
    );

    act(() => {
      vi.advanceTimersByTime(120);
    });
    rerender({ busy: false });
    rerender({ busy: true });

    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(result.current).toBe(true);
  });
});
