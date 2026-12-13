import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import useLiveLogs from "./useLiveLogs";

// A stream the test pushes chunks into, so logs can arrive at chosen moments
// (the throttle only has an effect when a second log lands inside the window).
function controlledStream() {
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  return {
    response: { ok: true, status: 200, body, text: async () => "" } as unknown as Response,
    push: (id: string) => controller.enqueue(encoder.encode(`event: log\ndata: {"id":"${id}"}\n\n`)),
  };
}

describe("useLiveLogs", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("fires immediately, then once more for logs inside the throttle window", async () => {
    const stream = controlledStream();
    vi.stubGlobal("fetch", vi.fn(async () => stream.response) as unknown as typeof fetch);
    const onNewLog = vi.fn();
    renderHook(() => useLiveLogs({ onNewLog, throttleMs: 1500 }));

    await act(async () => {
      stream.push("a");
      await vi.advanceTimersByTimeAsync(0);
    });
    // Leading call: first log refreshes right away.
    expect(onNewLog).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
      stream.push("b");
      await vi.advanceTimersByTimeAsync(0);
    });
    // Inside the window: deferred, not dropped.
    expect(onNewLog).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1400);
    });
    // Trailing call: the last log still triggers one refresh.
    expect(onNewLog).toHaveBeenCalledTimes(2);
  });

  it("does not reconnect when the callback identity changes", async () => {
    const stream = controlledStream();
    const fetchMock = vi.fn(async () => stream.response);
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const { rerender } = renderHook(
      ({ cb }: { cb: () => void }) => useLiveLogs({ onNewLog: cb }),
      { initialProps: { cb: () => {} } },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const callsAfterMount = fetchMock.mock.calls.length;
    rerender({ cb: () => {} });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock.mock.calls.length).toBe(callsAfterMount);
  });
});
