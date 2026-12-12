// usePlaygroundChat — state machine for the Playground conversation.
//
// It appends a user turn and a pending assistant turn, streams deltas into
// the assistant turn (content + reasoning), tracks TTFT/usage/served model,
// keeps partial output when the request is stopped or fails, and can retry
// the last request (the failed exchange is replaced, not duplicated).
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, streamSSE } from "@/lib/apiClient";
import { api } from "@/lib/apiEndpoints";

export interface PlaygroundUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  /** prompt_tokens_details.cached_tokens (already included in prompt_tokens). */
  cached_tokens?: number;
  /** completion_tokens_details.reasoning_tokens. */
  reasoning_tokens?: number;
}

export interface PlaygroundTurn {
  id: number;
  role: "user" | "assistant";
  content: string;
  thinking?: string;
  model?: string;
  usage?: PlaygroundUsage;
  durationMs?: number;
  /** Time until the first content/reasoning delta, ms (streaming only). */
  ttftMs?: number;
  /** The user aborted the request; content below is whatever arrived. */
  stopped?: boolean;
  error?: Error;
}

export interface PlaygroundRequest {
  model: string;
  system: string;
  stream: boolean;
  temperature?: number;
  maxTokens?: number;
  reasoningEffort?: string;
}

interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

const STREAM_PATH = "/v1/chat/completions";

function normalizeUsage(raw: unknown): PlaygroundUsage | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const u = raw as {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
    completion_tokens_details?: { reasoning_tokens?: number };
  };
  return {
    prompt_tokens: u.prompt_tokens,
    completion_tokens: u.completion_tokens,
    total_tokens: u.total_tokens,
    cached_tokens: u.prompt_tokens_details?.cached_tokens,
    reasoning_tokens: u.completion_tokens_details?.reasoning_tokens,
  };
}

/** Prior turns as wire messages: errored, stopped or empty answers are dropped. */
function historyFor(turns: PlaygroundTurn[]): ChatMessage[] {
  return turns.flatMap<ChatMessage>((turn) => {
    if (turn.role === "user") return [{ role: "user", content: turn.content }];
    if (turn.error || turn.stopped || !turn.content) return [];
    return [{ role: "assistant", content: turn.content }];
  });
}

export default function usePlaygroundChat() {
  const [turns, setTurns] = useState<PlaygroundTurn[]>([]);
  const [running, setRunning] = useState(false);
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const runningRef = useRef(running);
  runningRef.current = running;
  const abortRef = useRef<AbortController | null>(null);
  const lastRequestRef = useRef<{
    prompt: string;
    request: PlaygroundRequest;
  } | null>(null);
  const idRef = useRef(0);

  const patch = useCallback(
    (id: number, update: (turn: PlaygroundTurn) => PlaygroundTurn) => {
      setTurns((prev) => prev.map((t) => (t.id === id ? update(t) : t)));
    },
    [],
  );

  // Streamed deltas arrive per token; coalescing them into one paint per
  // frame keeps the markdown re-parse (O(n) per update) from running
  // hundreds of times a second on a long answer.
  const pendingPatch = useRef<{
    id: number;
    next: (turn: PlaygroundTurn) => PlaygroundTurn;
  } | null>(null);
  const frameRef = useRef(0);
  const flushPending = useCallback(() => {
    frameRef.current = 0;
    const queued = pendingPatch.current;
    pendingPatch.current = null;
    if (queued) patch(queued.id, queued.next);
  }, [patch]);
  const patchThrottled = useCallback(
    (id: number, next: (turn: PlaygroundTurn) => PlaygroundTurn) => {
      pendingPatch.current = { id, next };
      if (frameRef.current) return;
      const schedule =
        typeof requestAnimationFrame === "function"
          ? requestAnimationFrame
          : (cb: () => void) => setTimeout(cb, 16);
      frameRef.current = schedule(flushPending) as unknown as number;
    },
    [flushPending],
  );
  const cancelPending = useCallback(() => {
    if (frameRef.current) {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(frameRef.current);
      } else {
        clearTimeout(frameRef.current);
      }
      frameRef.current = 0;
    }
    pendingPatch.current = null;
  }, []);
  // Apply the queued patch synchronously: at the end of a stream the last
  // deltas must not be dropped just because their frame never fired.
  const flushNow = useCallback(() => {
    if (frameRef.current) {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(frameRef.current);
      } else {
        clearTimeout(frameRef.current);
      }
      frameRef.current = 0;
    }
    const queued = pendingPatch.current;
    pendingPatch.current = null;
    if (queued) patch(queued.id, queued.next);
  }, [patch]);

  const run = useCallback(
    async (
      prompt: string,
      request: PlaygroundRequest,
      base: PlaygroundTurn[],
    ) => {
      const userId = ++idRef.current;
      const assistantId = ++idRef.current;
      const started = performance.now();
      const messages: ChatMessage[] = [
        ...(request.system.trim()
          ? [{ role: "system" as const, content: request.system.trim() }]
          : []),
        ...historyFor(base),
        { role: "user" as const, content: prompt },
      ];
      const body: Record<string, unknown> = {
        model: request.model,
        messages,
        stream: request.stream,
      };
      if (request.temperature !== undefined) body.temperature = request.temperature;
      if (request.maxTokens !== undefined) body.max_tokens = request.maxTokens;
      if (request.reasoningEffort) body.reasoning_effort = request.reasoningEffort;

      setTurns([
        ...base,
        { id: userId, role: "user", content: prompt },
        { id: assistantId, role: "assistant", content: "", model: request.model },
      ]);
      setRunning(true);
      const controller = new AbortController();
      abortRef.current = controller;
      let lastSnapshot: PlaygroundTurn = {
        id: assistantId,
        role: "assistant",
        content: "",
        model: request.model,
      };

      try {
        if (request.stream) {
          let content = "";
          let thinking = "";
          let usage: PlaygroundUsage | undefined;
          let served: string | undefined;
          let ttft: number | undefined;
          await streamSSE(
            STREAM_PATH,
            (_event, data) => {
              let parsed: {
                model?: string;
                error?: { message?: string; code?: string; status?: number };
                choices?: Array<{
                  delta?: { content?: string; reasoning_content?: string };
                }>;
                usage?: unknown;
              };
              try {
                parsed = JSON.parse(data);
              } catch {
                return; // keepalive / [DONE]
              }
              if (parsed.error) {
                // The router can fail after committing the stream: surface it
                // instead of ending the turn silently.
                throw new ApiError(
                  parsed.error.status ?? 0,
                  parsed.error.message ?? "Stream gagal.",
                  parsed.error.code,
                );
              }
              const delta = parsed.choices?.[0]?.delta;
              const nextContent = delta?.content ?? "";
              const nextThinking = delta?.reasoning_content ?? "";
              if ((nextContent || nextThinking) && ttft === undefined) {
                ttft = performance.now() - started;
              }
              if (nextContent) content += nextContent;
              if (nextThinking) thinking += nextThinking;
              if (parsed.usage) usage = normalizeUsage(parsed.usage);
              if (parsed.model) served = parsed.model;
              lastSnapshot = {
                ...lastSnapshot,
                content,
                thinking: thinking || undefined,
                model: served ?? lastSnapshot.model,
                usage: usage ?? lastSnapshot.usage,
                ttftMs: ttft,
                durationMs: performance.now() - started,
              };
              patchThrottled(assistantId, () => lastSnapshot);
            },
            controller.signal,
            { method: "POST", body: JSON.stringify(body) },
          );
          flushNow();
          patch(assistantId, (t) => ({ ...t, durationMs: performance.now() - started }));
        } else {
          const res = await api.chat(body);
          const choice = (
            res.choices as
              | Array<{ message?: { content?: string }; text?: string }>
              | undefined
          )?.[0];
          patch(assistantId, (t) => ({
            ...t,
            content: choice?.message?.content ?? choice?.text ?? "",
            model: typeof res.model === "string" ? res.model : request.model,
            usage: normalizeUsage(res.usage),
            durationMs: performance.now() - started,
          }));
        }
      } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        // Keep what already streamed before the failure, so the partial
        // answer is not lost behind the error box.
        flushNow();
        patch(assistantId, (t) => {
          const merged = { ...lastSnapshot, ...t } as PlaygroundTurn;
          return {
            ...merged,
            durationMs: performance.now() - started,
            ...(err.name === "AbortError" ? { stopped: true } : { error: err }),
          };
        });
      } finally {
        cancelPending();
        setRunning(false);
        abortRef.current = null;
      }
    },
    [patch, patchThrottled, flushNow, cancelPending],
  );

  const send = useCallback(
    (prompt: string, request: PlaygroundRequest) => {
      if (runningRef.current) return;
      lastRequestRef.current = { prompt, request };
      void run(prompt, request, turnsRef.current);
    },
    [run],
  );

  // Retry / regenerate / drop only make sense on a settled thread: while a
  // request runs there is exactly one action, stop.
  const editable = !running;

  /** Re-run the last request, replacing the failed exchange. */
  const retry = useCallback(() => {
    const last = lastRequestRef.current;
    if (!last || runningRef.current) return;
    const history = turnsRef.current;
    let index = -1;
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i].role === "user") {
        index = i;
        break;
      }
    }
    void run(last.prompt, last.request, index >= 0 ? history.slice(0, index) : []);
  }, [run]);

  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const reset = useCallback(() => {
    if (runningRef.current) return;
    setTurns([]);
    lastRequestRef.current = null;
  }, []);

  /** Drop a pair (user + assistant) by index, e.g. a bad exchange. */
  const removeExchange = useCallback(
    (exchange: number) => {
      if (runningRef.current) return;
      setTurns((prev) => {
        const next = [...prev];
        // Turns alternate user/assistant, so the pair starts at 2*exchange.
        next.splice(exchange * 2, 2);
        return next;
      });
    },
    [],
  );

  // Leaving the page aborts an in-flight request instead of leaving it
  // streaming into an unmounted tree.
  useEffect(() => () => abortRef.current?.abort(), []);

  // Escape stops the in-flight request, unless a dropdown or dialog owns the
  // key (its own Escape must close that surface first).
  useEffect(() => {
    if (!running) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const target = e.target as Element | null;
      if (target?.closest?.('[role="listbox"],[role="dialog"]')) return;
      abortRef.current?.abort();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [running]);

  return { turns, running, editable, send, stop, retry, reset, removeExchange };
}
