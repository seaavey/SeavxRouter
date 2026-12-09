import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearch } from "@tanstack/react-router";
import { Play, Square, Trash2 } from "lucide-react";
import { api } from "@/lib/apiEndpoints"
import { streamSSE, type ApiError } from "@/lib/apiClient";
import { adminCombosQueryOptions, modelsQueryOptions } from "@/lib/queries";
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
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  fmtDuration,
  fmtNum,
} from "@/components/ui";

interface PlaygroundResult {
  content: string;
  durationMs: number;
  model?: string;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
}

/**
 * Send one real chat request through the router and show the answer, usage,
 * and latency. Streaming accumulates deltas live; errors are surfaced in
 * the result area instead of failing silently.
 */
export default function PlaygroundPage() {
  const { toast } = useSonner();
  const search = useSearch({ strict: false }) as { model?: string };
  const modelsQ = useQuery(modelsQueryOptions());
  const combosQ = useQuery(adminCombosQueryOptions());

  const modelIds = useMemo(() => {
    const ids = (modelsQ.data?.data ?? []).map((m) => m.id);
    const combos = combosQ.data;
    const comboIds: string[] = [];
    if (combos && !Array.isArray(combos) && "data" in combos && Array.isArray(combos.data)) {
      for (const c of combos.data) {
        if (c && typeof c === "object" && "name" in c) comboIds.push(`combo/${String(c.name)}`);
      }
    }
    return [...new Set([...comboIds, ...ids])].sort();
  }, [modelsQ.data, combosQ.data]);

  const [model, setModel] = useState(search.model ?? "");
  const [system, setSystem] = useState("");
  const [prompt, setPrompt] = useState("");
  const [stream, setStream] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<PlaygroundResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const effectiveModel = model || search.model || modelIds[0] || "";

  const stop = () => {
    abortRef.current?.abort();
  };

  const send = async () => {
    if (!effectiveModel || prompt.trim() === "" || running) return;
    setRunning(true);
    setError(null);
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
              setResult({ content, durationMs: performance.now() - started, model: servedModel, usage });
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
        setResult({ content, durationMs: performance.now() - started, model: servedModel, usage });
      } else {
        const res = await api.chat({ model: effectiveModel, messages, stream: false });
        const choice = (res.choices as Array<{ message?: { content?: string }; text?: string }> | undefined)?.[0];
        const content = choice?.message?.content ?? choice?.text ?? "";
        setResult({
          content,
          durationMs: performance.now() - started,
          model: typeof res.model === "string" ? res.model : effectiveModel,
          usage: res.usage as PlaygroundResult["usage"],
        });
      }
    } catch (e) {
      if ((e as Error).name === "AbortError") {
        setResult((prev) =>
          prev ? { ...prev, content: prev.content || "(dihentikan)", durationMs: performance.now() - started } : prev,
        );
      } else {
        const message = (e as ApiError)?.message ?? (e as Error).message;
        setError(message);
        toast.error(`Playground gagal: ${message}`);
        setResult(null);
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Playground"
        description="Kirim satu request chat asli lewat router ini dan lihat respons, token, serta latensinya."
      />

      {modelsQ.isError ? (
        <ErrorBox error={modelsQ.error} onRetry={() => void modelsQ.refetch()} />
      ) : modelIds.length === 0 && !modelsQ.isPending ? (
        <EmptyState
          title="Belum ada model tersedia"
          hint="Login ke minimal satu provider dulu, lalu model akan muncul di sini."
        />
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          <Card title="Request" subtitle="Model dan prompt yang dikirim ke /v1/chat/completions">
            <div className="space-y-3">
              <div>
                <Label htmlFor="pg-model" className="text-[13px]">
                  Model / combo
                </Label>
                <Select value={effectiveModel} onValueChange={setModel}>
                  <SelectTrigger
                    id="pg-model"
                    aria-label="Model / combo"
                    className="mt-1 w-full font-mono text-[12.5px]"
                  >
                    <SelectValue placeholder="Pilih model…" />
                  </SelectTrigger>
                  <SelectContent className="font-mono text-[12.5px]">
                    {modelIds.map((id) => (
                      <SelectItem key={id} value={id}>
                        {id}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="pg-system" className="text-[13px]">
                  System prompt (opsional)
                </Label>
                <Textarea
                  id="pg-system"
                  value={system}
                  onChange={(e) => setSystem(e.target.value)}
                  rows={2}
                  placeholder="Mis. Jawab ringkas dalam Bahasa Indonesia."
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="pg-prompt" className="text-[13px]">
                  Pesan user
                </Label>
                <Textarea
                  id="pg-prompt"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  rows={4}
                  placeholder="Tulis pertanyaan atau perintah uji…"
                  className="mt-1"
                />
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-[13px] text-muted">
                  <Checkbox checked={stream} onChange={(e) => setStream(e.target.checked)} aria-label="Streaming" />
                  Streaming
                </label>
                <span className="ml-auto flex gap-2">
                  {running && (
                    <Button variant="danger" onClick={stop}>
                      <Square size={13} aria-hidden="true" />
                      Berhenti
                    </Button>
                  )}
                  <Button onClick={() => void send()} disabled={running || prompt.trim() === "" || !effectiveModel}>
                    <Play size={13} aria-hidden="true" />
                    {running ? "Mengirim…" : "Kirim"}
                  </Button>
                </span>
              </div>
            </div>
          </Card>

          <Card title="Respons" subtitle="Jawaban model, pemakaian token, dan waktu respons">
            {error ? (
              <div className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2.5 text-[13px] text-danger" role="alert">
                Request gagal: {error}
              </div>
            ) : !result ? (
              <EmptyState
                title="Belum ada hasil"
                hint="Isi prompt lalu tekan Kirim. Hasil dan error akan tampil di sini."
              />
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">
                  <span>
                    Model: <span className="font-mono text-ink">{result.model ?? effectiveModel}</span>
                  </span>
                  <span>
                    Waktu: <span className="text-ink tabular-nums">{fmtDuration(result.durationMs)}</span>
                  </span>
                  {result.usage && (
                    <span>
                      Token:{" "}
                      <span className="text-ink tabular-nums">
                        {fmtNum(result.usage.total_tokens ?? (result.usage.prompt_tokens ?? 0) + (result.usage.completion_tokens ?? 0))} total
                        {result.usage.prompt_tokens !== undefined && ` (${fmtNum(result.usage.prompt_tokens)} in`}
                        {result.usage.completion_tokens !== undefined && ` · ${fmtNum(result.usage.completion_tokens)} out)`}
                      </span>
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setResult(null)}
                    disabled={running}
                    className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[12px] font-medium text-muted hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50"
                  >
                    <Trash2 size={12} aria-hidden="true" />
                    Hapus hasil
                  </button>
                </div>
                <pre className="max-h-96 overflow-auto rounded-lg border border-border bg-surface-2/50 px-3 py-2.5 text-[13px] whitespace-pre-wrap break-words">
                  {result.content || (running ? "Menunggu…" : "(respons kosong)")}
                </pre>
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
