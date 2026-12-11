import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { Check, Copy, LoaderCircle, Play, Square, Trash } from "lucide-react";
import { api } from "@/lib/apiEndpoints";
import { streamSSE } from "@/lib/apiClient";
import { normalizeList } from "@/lib/apiNormalizers";
import { adminCombosQueryOptions, modelsQueryOptions } from "@/lib/queries";
import useDelayedFlag from "@/hooks/useDelayedFlag";
import useSonner from "@/hooks/useSonner";
import {
  Button,
  Card,
  Checkbox,
  EmptyState,
  ErrorBox,
  Label,
  PageHeader,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
  Textarea,
  fmtDuration,
  fmtNum,
  fmtProvider,
} from "@/components/ui";
import PlaygroundSkeleton from "@/components/skeletons/playground/PlaygroundSkeleton";

interface PlaygroundResult {
  content: string;
  durationMs: number;
  model?: string;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  /** The user aborted the request; content below is whatever arrived. */
  stopped?: boolean;
}

const MODEL_LABEL = "Model / combo";
const SYSTEM_HINT = "Opsional. Instruksi peran atau gaya sebelum pesan user.";
const PROMPT_HINT = "Ctrl/⌘ + Enter untuk kirim.";

/**
 * Send one real chat request through the router and show the answer, usage,
 * and latency. Streaming accumulates deltas live; errors are surfaced in the
 * result area (keeping any partial answer) instead of failing silently.
 */
export default function PlaygroundPage() {
  const { toast } = useSonner();
  const search = useSearch({ strict: false }) as { model?: string };
  const modelsQ = useQuery(modelsQueryOptions());
  const combosQ = useQuery(adminCombosQueryOptions());

  // Combo ids first: they are the operator's own presets, and the catalog
  // below them can hold thousands of raw model ids.
  const modelIds = useMemo(() => {
    const ids = (modelsQ.data?.data ?? []).map((m) => m.id);
    const comboIds = (combosQ.data ? normalizeList(combosQ.data) : []).map(
      (c) => `combo/${c.name}`,
    );
    return [...new Set([...comboIds, ...ids])].sort();
  }, [modelsQ.data, combosQ.data]);

  // The flat list is unusable at catalog scale, so options are grouped by
  // the id's own namespace (combo/ first, then providers).
  const modelGroups = useMemo(() => {
    const groups = new Map<string, string[]>();
    for (const id of modelIds) {
      const key = id.startsWith("combo/")
        ? "Combo"
        : id.includes("/")
          ? id.split("/")[0]
          : "Lainnya";
      const list = groups.get(key);
      if (list) list.push(id);
      else groups.set(key, [id]);
    }
    return [...groups.entries()].sort(([a], [b]) => {
      if (a === "Combo") return -1;
      if (b === "Combo") return 1;
      return a.localeCompare(b);
    });
  }, [modelIds]);

  const [model, setModel] = useState(search.model ?? "");
  const [system, setSystem] = useState("");
  const [prompt, setPrompt] = useState("");
  const [stream, setStream] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<PlaygroundResult | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [copied, setCopied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const effectiveModel = model || search.model || modelIds[0] || "";
  const canSend = effectiveModel !== "" && prompt.trim() !== "";

  useEffect(
    () => () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    },
    [],
  );

  // Escape stops the in-flight request, like every other playground.
  useEffect(() => {
    if (!running) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") abortRef.current?.abort();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [running]);

  const stop = () => {
    abortRef.current?.abort();
  };

  const send = async () => {
    if (!canSend || running) return;
    setRunning(true);
    setError(null);
    setCopied(false);
    setResult({ content: "", durationMs: 0 });
    const started = performance.now();
    const messages = [
      ...(system.trim() ? [{ role: "system", content: system.trim() }] : []),
      { role: "user", content: prompt.trim() },
    ];
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      if (stream) {
        let content = "";
        let usage: PlaygroundResult["usage"];
        let servedModel: string | undefined;
        await streamSSE(
          "/v1/chat/completions",
          (_event, data) => {
            try {
              const parsed = JSON.parse(data) as {
                model?: string;
                choices?: Array<{ delta?: { content?: string } }>;
                usage?: PlaygroundResult["usage"];
              };
              const delta = parsed.choices?.[0]?.delta?.content ?? "";
              if (delta) content += delta;
              if (parsed.usage) usage = parsed.usage;
              if (parsed.model) servedModel = parsed.model;
              setResult({
                content,
                durationMs: performance.now() - started,
                model: servedModel,
                usage,
              });
            } catch {
              // Keepalive / non-JSON chunks are ignored.
            }
          },
          controller.signal,
          {
            method: "POST",
            body: JSON.stringify({ model: effectiveModel, messages, stream: true }),
          },
        );
        setResult({
          content,
          durationMs: performance.now() - started,
          model: servedModel,
          usage,
        });
      } else {
        const res = await api.chat({ model: effectiveModel, messages, stream: false });
        const choice = (
          res.choices as
            | Array<{ message?: { content?: string }; text?: string }>
            | undefined
        )?.[0];
        const content = choice?.message?.content ?? choice?.text ?? "";
        setResult({
          content,
          durationMs: performance.now() - started,
          model: typeof res.model === "string" ? res.model : effectiveModel,
          usage: res.usage as PlaygroundResult["usage"],
        });
      }
    } catch (e) {
      const durationMs = performance.now() - started;
      if ((e as Error).name === "AbortError") {
        // Keep whatever streamed in; only an empty answer gets the marker.
        setResult((prev) =>
          prev
            ? {
                ...prev,
                durationMs,
                stopped: true,
                content: prev.content || "(dihentikan sebelum ada output)",
              }
            : prev,
        );
      } else {
        setError(e instanceof Error ? e : new Error(String(e)));
        setResult((prev) => (prev ? { ...prev, durationMs } : prev));
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  const onComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void send();
    }
  };

  const copyResult = async () => {
    const content = result?.content;
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 1500);
      toast.success("Respons disalin.");
    } catch {
      toast.error("Gagal menyalin respons.");
    }
  };

  const usage = result?.usage;
  const usageTotal =
    usage?.total_tokens ??
    (usage
      ? (usage.prompt_tokens ?? 0) + (usage.completion_tokens ?? 0)
      : undefined);

  // Held for 120ms so the skeleton does not flash when the catalog is
  // already cached and arrives before that.
  const skeletonVisible = useDelayedFlag(120);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Playground"
        description="Kirim satu request chat asli lewat router ini dan lihat respons, token, serta latensinya."
      />

      {modelsQ.isPending ? (
        skeletonVisible ? (
          <PlaygroundSkeleton />
        ) : (
          <div className="h-4" aria-hidden="true" />
        )
      ) : modelsQ.isError ? (
        <ErrorBox error={modelsQ.error} onRetry={() => void modelsQ.refetch()} />
      ) : modelIds.length === 0 ? (
        <EmptyState
          title="Belum ada model tersedia"
          hint="Login ke minimal satu provider dulu, lalu model akan muncul di sini."
          action={
            <Link
              to="/providers"
              className="text-[13px] font-medium text-accent hover:underline"
            >
              Buka halaman Providers
            </Link>
          }
        />
      ) : (
        <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
          <Card
            title="Request"
            subtitle="Dikirim ke /v1/chat/completions"
            className="min-w-0"
          >
            <div className="space-y-4">
              <div>
                <Label htmlFor="pg-model" className="text-[13px]">
                  {MODEL_LABEL}
                </Label>
                <Select
                  value={effectiveModel}
                  onValueChange={setModel}
                  disabled={running}
                >
                  <SelectTrigger
                    id="pg-model"
                    aria-label={MODEL_LABEL}
                    className="h-8 w-full font-mono text-[12.5px]"
                  >
                    <SelectValue placeholder="Pilih model…" />
                  </SelectTrigger>
                  <SelectContent className="font-mono text-[12.5px]">
                    {modelGroups.map(([group, ids]) => (
                      <SelectGroup key={group}>
                        <SelectLabel>
                          {group === "Combo" ? "Combo" : fmtProvider(group)}
                        </SelectLabel>
                        {ids.map((id) => (
                          <SelectItem key={id} value={id}>
                            {id}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <Textarea
                id="pg-system"
                label="System prompt"
                hint={SYSTEM_HINT}
                value={system}
                onChange={(e) => setSystem(e.target.value)}
                onKeyDown={onComposerKeyDown}
                rows={2}
                placeholder="Mis. Jawab ringkas dalam Bahasa Indonesia."
              />

              <Textarea
                id="pg-prompt"
                label="Pesan user"
                hint={PROMPT_HINT}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={onComposerKeyDown}
                rows={5}
                placeholder="Tulis pertanyaan atau perintah uji…"
              />

              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border pt-3">
                <label className="flex items-center gap-2 text-[12.5px] text-muted">
                  <Checkbox
                    checked={stream}
                    onChange={(e) => setStream(e.target.checked)}
                    disabled={running}
                    aria-label="Streaming"
                  />
                  Streaming
                </label>
                <span className="ml-auto flex gap-2">
                  {running ? (
                    <Button variant="danger" onClick={stop}>
                      <Square size={13} aria-hidden="true" />
                      Berhenti
                    </Button>
                  ) : (
                    <Button onClick={() => void send()} disabled={!canSend}>
                      <Play size={13} aria-hidden="true" />
                      Kirim
                    </Button>
                  )}
                </span>
              </div>
            </div>
          </Card>

          <Card
            title="Respons"
            subtitle="Jawaban model, pemakaian token, dan waktu respons"
            bodyClassName="!px-0 !py-0"
            className="min-w-0 xl:sticky xl:top-20 xl:self-start"
          >
            <span className="sr-only" aria-live="polite">
              {running
                ? "Mengirim request…"
                : result
                  ? "Respons diterima."
                  : ""}
            </span>

            {error && (
              <div className="px-4 pt-3">
                <ErrorBox
                  error={error}
                  onRetry={() => void send()}
                />
              </div>
            )}

            {result ? (
              <>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border px-4 py-2 text-[12px] text-muted">
                  <span
                    className="min-w-0 max-w-full truncate font-mono text-ink"
                    title={result.model ?? effectiveModel}
                  >
                    {result.model ?? effectiveModel}
                  </span>
                  <span className="whitespace-nowrap">
                    Waktu{" "}
                    <span className="text-ink tabular-nums">
                      {fmtDuration(result.durationMs)}
                    </span>
                  </span>
                  {usageTotal !== undefined && (
                    <span className="whitespace-nowrap">
                      Token{" "}
                      <span className="text-ink tabular-nums">
                        {fmtNum(usageTotal)}
                      </span>
                      {usage?.prompt_tokens !== undefined && (
                        <span className="text-faint">
                          {" "}
                          · in {fmtNum(usage.prompt_tokens)}
                        </span>
                      )}
                      {usage?.completion_tokens !== undefined && (
                        <span className="text-faint">
                          {" "}
                          · out {fmtNum(usage.completion_tokens)}
                        </span>
                      )}
                    </span>
                  )}
                  {running && (
                    <span className="inline-flex items-center gap-1 text-accent">
                      <LoaderCircle
                        size={12}
                        aria-hidden="true"
                        className="animate-spin motion-reduce:animate-none"
                      />
                      mengirim
                    </span>
                  )}
                  {result.stopped && (
                    <span className="whitespace-nowrap text-warning">
                      dihentikan
                    </span>
                  )}
                  <span className="ml-auto flex items-center gap-0.5">
                    <Button
                      variant="icon"
                      size="sm"
                      onClick={() => void copyResult()}
                      disabled={!result.content}
                      aria-label="Salin respons"
                      title={copied ? "Tersalin" : "Salin respons"}
                      className="border-transparent bg-transparent text-muted hover:bg-surface-2 hover:text-ink"
                    >
                      {copied ? (
                        <Check size={13} aria-hidden="true" />
                      ) : (
                        <Copy size={13} aria-hidden="true" />
                      )}
                    </Button>
                    <Button
                      variant="icon"
                      size="sm"
                      onClick={() => setResult(null)}
                      disabled={running}
                      aria-label="Hapus hasil"
                      title="Hapus hasil"
                      className="border-transparent bg-transparent text-muted hover:bg-surface-2 hover:text-ink"
                    >
                      <Trash size={13} aria-hidden="true" />
                    </Button>
                  </span>
                </div>
                <div className="px-4 py-3">
                  <pre
                    aria-label="Isi respons"
                    tabIndex={0}
                    className="max-h-[26rem] overflow-auto rounded-lg border border-border bg-surface-2/50 px-3 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap break-words"
                  >
                    {result.content ||
                      (running ? "Menunggu…" : "(respons kosong)")}
                  </pre>
                </div>
              </>
            ) : (
              !error && (
                <div className="px-4 py-4">
                  <EmptyState
                    title="Belum ada hasil"
                    hint="Pilih model, tulis pesan, lalu Kirim. Hasil dan error tampil di sini."
                  />
                </div>
              )
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
