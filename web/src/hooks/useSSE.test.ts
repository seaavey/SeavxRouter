import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useSSE } from "./useSSE";

// streamSSE reads the response body as a ReadableStream of SSE text chunks.
function sseResponse(chunks: string[]) {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return { ok: true, status: 200, body, text: async () => "" } as unknown as Response;
}

describe("useSSE", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("stays connecting until the first event, then opens and buffers messages", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        sseResponse([
          "retry: 3000\n\nevent: ready\ndata: {}\n\n",
          'event: log\ndata: {"id":"a"}\n\n',
          'event: log\ndata: {"id":"b"}\n\n',
        ]),
      ) as unknown as typeof fetch,
    );

    const { result } = renderHook(() =>
      useSSE<{ id: string }>({ path: "/v1/logging/stream", event: "log", retry: false }),
    );
    expect(result.current.status).toBe("connecting");

    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    // prepend order: newest first.
    expect(result.current.messages.map((m) => m.id)).toEqual(["b", "a"]);
    expect(result.current.last?.id).toBe("b");
  });

  it("sets an error status when the stream fails without retry", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 401,
        body: null,
        text: async () => "",
      })) as unknown as typeof fetch,
    );

    const { result } = renderHook(() =>
      useSSE({ path: "/v1/logging/stream", retry: false }),
    );
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error).toContain("401");
  });

  it("closes the connection on demand", async () => {
    // Server keeps the stream open: closing must come from the caller.
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          ({
            ok: true,
            status: 200,
            body: new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(
                  new TextEncoder().encode("event: ready\ndata: {}\n\n"),
                );
              },
            }),
            text: async () => "",
          }) as unknown as Response,
      ) as unknown as typeof fetch,
    );
    const { result } = renderHook(() => useSSE({ path: "/v1/logging/stream" }));
    await waitFor(() => expect(result.current.status).toBe("open"));
    act(() => result.current.close());
    expect(result.current.status).toBe("idle");
  });
});
