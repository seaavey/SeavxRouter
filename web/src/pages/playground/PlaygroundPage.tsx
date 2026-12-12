import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import {
  ArrowDown,
  Check,
  ChevronDown,
  Copy,
  LoaderCircle,
  RotateCcw,
  Send,
  Square,
  Trash2,
} from "lucide-react";
import { normalizeList } from "@/lib/apiNormalizers";
import { adminCombosQueryOptions, modelsQueryOptions } from "@/lib/queries";
import { versionedGet, versionedSet } from "@/lib/storage";
import useDelayedFlag from "@/hooks/useDelayedFlag";
import usePlaygroundChat, {
  type PlaygroundRequest,
  type PlaygroundTurn,
} from "@/hooks/usePlaygroundChat";
import useSonner from "@/hooks/useSonner";
import {
  Button,
  Card,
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
  Switch,
  fmtDuration,
  fmtNum,
  fmtProvider,
} from "@/components/ui";
import Inputs from "@/components/ui/inputs";
import PlaygroundSkeleton from "@/components/skeletons/playground/PlaygroundSkeleton";
import Markdown, { ThinkingBlock } from "./Markdown";

const EXAMPLES = [
  "Ringkas isi repo ini dalam 5 poin.",
  "Tulis fungsi Go untuk parse JSONC.",
  "Review kode ini dan cari bug-nya.",
];

const EFFORTS = ["", "low", "medium", "high"] as const;

// Request setup survives a page switch: re-typing the system prompt and
// parameters after every visit is the main friction of a test bed. Stored
// through the versioned storage helper (safe in private mode).
const SETTINGS_KEY = "seavx-playground-settings";

interface SavedSettings {
  model?: string;
  system?: string;
  stream?: boolean;
  temperature?: string;
  maxTokens?: string;
  effort?: string;
}

function loadSettings(): SavedSettings {
  const raw = versionedGet(SETTINGS_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as SavedSettings;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveSettings(settings: SavedSettings) {
  versionedSet(SETTINGS_KEY, JSON.stringify(settings));
}

/**
 * Playground: send real chat requests through this router and watch the
 * conversation, reasoning, latency and token usage. The thread is
 * multi-turn (each request carries the earlier turns), a failed or stopped
 * answer keeps its partial content, and the last exchange can be retried,
 * regenerated or dropped.
 */
export default function PlaygroundPage() {
  const { toast } = useSonner();
  const search = useSearch({ strict: false }) as { model?: string };
  const modelsQ = useQuery(modelsQueryOptions());
  const combosQ = useQuery(adminCombosQueryOptions());
  const chat = usePlaygroundChat();
  const saved = useMemo(loadSettings, []);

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

  // ?model= (deep link from the Models page) wins over the saved choice.
  const [model, setModel] = useState(search.model ?? saved.model ?? "");
  const [system, setSystem] = useState(saved.system ?? "");
  const [prompt, setPrompt] = useState("");
  const [stream, setStream] = useState(saved.stream ?? true);
  const [paramsOpen, setParamsOpen] = useState(
    Boolean(saved.temperature || saved.maxTokens || saved.effort),
  );
  const [temperature, setTemperature] = useState(saved.temperature ?? "");
  const [maxTokens, setMaxTokens] = useState(saved.maxTokens ?? "");
  const [effort, setEffort] = useState(saved.effort ?? "");

  const promptRef = useRef<HTMLTextAreaElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const [atBottom, setAtBottom] = useState(true);

  const effectiveModel = model || search.model || modelIds[0] || "";
  const canSend = effectiveModel !== "" && prompt.trim() !== "" && !chat.running;

  useEffect(() => {
    saveSettings({ model, system, stream, temperature, maxTokens, effort });
  }, [model, system, stream, temperature, maxTokens, effort]);

  // The composer grows with its text up to a cap, then scrolls.
  useLayoutEffect(() => {
    const el = promptRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [prompt]);

  const submit = () => {
    if (!canSend) return;
    const request: PlaygroundRequest = {
      model: effectiveModel,
      system,
      stream,
      temperature: temperature.trim() === "" ? undefined : Number(temperature),
      maxTokens: maxTokens.trim() === "" ? undefined : Number(maxTokens),
      reasoningEffort: effort || undefined,
    };
    chat.send(prompt.trim(), request);
    setPrompt("");
    stickToBottom.current = true;
    setAtBottom(true);
    promptRef.current?.focus();
  };

  // Follow the stream only while the reader is already at the bottom, so
  // scrolling up during a long answer is not yanked back down.
  useEffect(() => {
    const el = threadRef.current;
    if (!el || !stickToBottom.current) return;
    el.scrollTop = el.scrollHeight;
  }, [chat.turns]);

  const scrollToBottom = () => {
    const el = threadRef.current;
    if (!el) return;
    stickToBottom.current = true;
    setAtBottom(true);
    el.scrollTop = el.scrollHeight;
  };

  const onComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter") return; // Escape must still reach the stop handler
    // Enter here is send, not the activation key of a Select further up.
    e.stopPropagation();
    if (!e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  // Held for 120ms so the skeleton does not flash when the catalog is
  // already cached and arrives before that.
  const skeletonVisible = useDelayedFlag(120);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Playground"
        description="Kirim request chat asli lewat router ini dan lihat jawaban, reasoning, token, serta latensinya."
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
        <div className="grid gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] xl:items-start">
          {/* Request setup: model, system prompt, parameters, streaming. */}
          <Card
            title="Request"
            subtitle="Dikirim ke /v1/chat/completions"
            className="min-w-0"
          >
            <div className="space-y-4">
              <div>
                <Label htmlFor="pg-model" className="text-[13px]">
                  Model / combo
                </Label>
                <Select
                  value={effectiveModel}
                  onValueChange={setModel}
                  disabled={chat.running}
                >
                  <SelectTrigger
                    id="pg-model"
                    aria-label="Model / combo"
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

              <Inputs.Field
                label="System prompt"
                hint="Opsional. Instruksi peran atau gaya sebelum pesan user."
                htmlFor="pg-system"
              >
                <textarea
                  id="pg-system"
                  rows={2}
                  value={system}
                  onChange={(e) => setSystem(e.target.value)}
                  placeholder="Mis. Jawab ringkas dalam Bahasa Indonesia."
                  className="w-full resize-y rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[13px] leading-5 text-ink placeholder:text-faint outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/15"
                />
              </Inputs.Field>

              <div className="border-t border-border pt-3">
                <button
                  type="button"
                  onClick={() => setParamsOpen((v) => !v)}
                  aria-expanded={paramsOpen}
                  aria-controls="pg-params"
                  className="flex w-full items-center gap-1.5 rounded-md py-0.5 text-left text-[12.5px] font-medium text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                >
                  <ChevronDown
                    size={13}
                    aria-hidden="true"
                    className={`transition-transform ${paramsOpen ? "rotate-180" : ""}`}
                  />
                  Parameter
                  <span className="ml-auto font-normal text-faint">
                    {[
                      temperature !== "" && `temp ${temperature}`,
                      maxTokens !== "" && `max ${maxTokens}`,
                      effort && `effort ${effort}`,
                    ]
                      .filter(Boolean)
                      .join(" · ") || "default"}
                  </span>
                </button>
                {paramsOpen && (
                  <div id="pg-params" className="mt-3 grid gap-3 sm:grid-cols-3">
                    <Inputs.NumberInput
                      id="pg-temperature"
                      label="Temperature"
                      value={temperature}
                      onChange={(e) => setTemperature(e.target.value)}
                      placeholder="default"
                      min={0}
                      max={2}
                      step={0.1}
                      disabled={chat.running}
                    />
                    <Inputs.NumberInput
                      id="pg-max-tokens"
                      label="Max tokens"
                      value={maxTokens}
                      onChange={(e) => setMaxTokens(e.target.value)}
                      placeholder="default"
                      min={1}
                      inputMode="numeric"
                      disabled={chat.running}
                    />
                    <div className="min-w-0">
                      <Label htmlFor="pg-effort">Reasoning effort</Label>
                      <Select
                        value={effort}
                        onValueChange={setEffort}
                        disabled={chat.running}
                      >
                        <SelectTrigger
                          id="pg-effort"
                          aria-label="Reasoning effort"
                          className="h-8 w-full"
                        >
                          <SelectValue placeholder="Default" />
                        </SelectTrigger>
                        <SelectContent>
                          {EFFORTS.map((value) => (
                            <SelectItem key={value} value={value}>
                              {value || "Default"}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                )}
              </div>

              <div className="border-t border-border pt-3">
                <Switch
                  checked={stream}
                  onChange={setStream}
                  label="Streaming"
                  hint={
                    chat.running
                      ? "Terkunci selama request berjalan."
                      : "Delta tampil live: teks, reasoning, dan TTFT."
                  }
                  disabled={chat.running}
                />
              </div>
            </div>
          </Card>

          {/* Conversation: the answer thread plus the composer. */}
          <Card
            title="Percakapan"
            subtitle="Riwayat dikirim ulang sebagai konteks di tiap request"
            actions={
              <Button
                variant="ghost"
                size="sm"
                onClick={chat.reset}
                disabled={!chat.editable || chat.turns.length === 0}
              >
                <RotateCcw size={12} aria-hidden="true" />
                Reset
              </Button>
            }
            bodyClassName="!px-0 !py-0"
            className="min-w-0 xl:sticky xl:top-20 xl:self-start"
          >
            <span className="sr-only" aria-live="polite">
              {chat.running
                ? "Mengirim request…"
                : chat.turns.length > 0
                  ? "Respons diterima."
                  : ""}
            </span>

            <div className="relative">
              <div
                ref={threadRef}
                aria-label="Riwayat percakapan"
                onScroll={(e) => {
                  const el = e.currentTarget;
                  const atEnd =
                    el.scrollHeight - el.scrollTop - el.clientHeight < 24;
                  stickToBottom.current = atEnd;
                  setAtBottom(atEnd);
                }}
                className="h-[min(58vh,32rem)] min-h-56 space-y-3 overflow-y-auto px-4 py-3"
              >
                {chat.turns.length === 0 ? (
                  <EmptyState
                    title="Belum ada percakapan"
                    hint="Pilih model, tulis pesan, lalu kirim. Jawaban, reasoning, dan error tampil di sini."
                    action={
                      <div className="flex max-w-lg flex-wrap justify-center gap-1.5">
                        {EXAMPLES.map((example) => (
                          <Button
                            key={example}
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setPrompt(example);
                              promptRef.current?.focus();
                            }}
                          >
                            {example}
                          </Button>
                        ))}
                      </div>
                    }
                  />
                ) : (
                  chat.turns.map((turn, index) => (
                    <TurnView
                      key={turn.id}
                      turn={turn}
                      exchange={Math.floor(index / 2)}
                      last={index === chat.turns.length - 1}
                      running={chat.running}
                      onRetry={chat.retry}
                      onRegenerate={chat.retry}
                      onDrop={chat.removeExchange}
                      onCopied={() => toast.success("Respons disalin.")}
                    />
                  ))
                )}
              </div>
              {!atBottom && chat.turns.length > 0 && (
                <Button
                  variant="icon"
                  size="md"
                  onClick={scrollToBottom}
                  aria-label="Ke pesan terbaru"
                  title="Ke pesan terbaru"
                  className="absolute right-4 bottom-3 rounded-full border-border-strong bg-surface text-ink shadow-md"
                >
                  <ArrowDown size={13} aria-hidden="true" />
                </Button>
              )}
            </div>

            <div className="border-t border-border px-4 py-3">
              <Label htmlFor="pg-prompt" className="sr-only">
                Pesan user
              </Label>
              <textarea
                id="pg-prompt"
                ref={promptRef}
                rows={1}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={onComposerKeyDown}
                placeholder="Tulis pertanyaan atau perintah uji…"
                className="max-h-[200px] w-full resize-none overflow-y-auto rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[13px] leading-5 text-ink placeholder:text-faint outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/15"
              />
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="text-[11.5px] text-faint">
                  Enter kirim · Shift+Enter baris baru · Esc stop
                </span>
                <span className="ml-auto flex items-center gap-2">
                  {chat.running ? (
                    <Button variant="danger" onClick={chat.stop}>
                      <Square size={13} aria-hidden="true" />
                      Berhenti
                    </Button>
                  ) : (
                    <Button onClick={submit} disabled={!canSend}>
                      <Send size={13} aria-hidden="true" />
                      Kirim
                    </Button>
                  )}
                </span>
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

/** One exchange: the user bubble, then the answer with its metadata line. */
function TurnView({
  turn,
  exchange,
  last,
  running,
  onRetry,
  onRegenerate,
  onDrop,
  onCopied,
}: {
  turn: PlaygroundTurn;
  exchange: number;
  last: boolean;
  running: boolean;
  onRetry: () => void;
  onRegenerate: () => void;
  onDrop: (exchange: number) => void;
  onCopied: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(copyTimer.current), []);

  if (turn.role === "user") {
    return (
      <div className="flex justify-end">
        <p className="max-w-[85%] rounded-lg rounded-br-sm bg-surface-2 px-3 py-2 text-[13px] leading-relaxed break-words whitespace-pre-wrap">
          {turn.content}
        </p>
      </div>
    );
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(turn.content);
      setCopied(true);
      onCopied();
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable; the answer stays selectable.
    }
  };

  const pending = running && last && !turn.content && !turn.thinking && !turn.error;
  const usage = turn.usage;
  const total =
    usage?.total_tokens ??
    (usage ? (usage.prompt_tokens ?? 0) + (usage.completion_tokens ?? 0) : undefined);

  return (
    <div className="space-y-1.5">
      {turn.thinking && <ThinkingBlock text={turn.thinking} />}

      {pending ? (
        <p className="inline-flex items-center gap-1.5 text-[12.5px] text-muted">
          <LoaderCircle
            size={12}
            aria-hidden="true"
            className="animate-spin motion-reduce:animate-none"
          />
          Menunggu…
        </p>
      ) : turn.content ? (
        <Markdown text={turn.content} />
      ) : turn.stopped ? (
        <p className="text-[12.5px] text-muted">(dihentikan sebelum ada output)</p>
      ) : !turn.error ? (
        <p className="text-[12.5px] text-muted">(respons kosong)</p>
      ) : null}

      {turn.error && (
        <ErrorBox error={turn.error} title="Request gagal" onRetry={onRetry} />
      )}

      {(turn.content || turn.durationMs !== undefined) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-faint">
          {turn.model && (
            <span className="max-w-full truncate font-mono" title={turn.model}>
              {turn.model}
            </span>
          )}
          {turn.ttftMs !== undefined && (
            <Meta label="TTFT" value={fmtDuration(turn.ttftMs)} />
          )}
          {turn.durationMs !== undefined && (
            <Meta label="total" value={fmtDuration(turn.durationMs)} />
          )}
          {total !== undefined && (
            <span className="whitespace-nowrap tabular-nums">
              token <span className="text-muted">{fmtNum(total)}</span>
              {usage?.prompt_tokens !== undefined && (
                <span>
                  {" "}
                  · in{" "}
                  {fmtNum((usage.prompt_tokens ?? 0) - (usage.cached_tokens ?? 0))}
                  {usage.cached_tokens
                    ? ` (+${fmtNum(usage.cached_tokens)} cache)`
                    : ""}
                </span>
              )}
              {usage?.completion_tokens !== undefined && (
                <span> · out {fmtNum(usage.completion_tokens)}</span>
              )}
              {usage?.reasoning_tokens ? (
                <span> · reasoning {fmtNum(usage.reasoning_tokens)}</span>
              ) : null}
            </span>
          )}
          {turn.stopped && <span className="text-warning">dihentikan</span>}
          {running && last && !turn.stopped && !turn.error && (
            <span className="inline-flex items-center gap-1 text-accent">
              <LoaderCircle
                size={11}
                aria-hidden="true"
                className="animate-spin motion-reduce:animate-none"
              />
              mengirim
            </span>
          )}
          {last && !running && (
            <span className="ml-auto flex items-center gap-0.5">
              {turn.content && (
                <Button
                  variant="icon"
                  size="sm"
                  onClick={() => void copy()}
                  aria-label="Salin respons"
                  title={copied ? "Tersalin" : "Salin respons"}
                  className="border-transparent bg-transparent text-muted hover:bg-surface-2 hover:text-ink"
                >
                  {copied ? (
                    <Check size={12} aria-hidden="true" />
                  ) : (
                    <Copy size={12} aria-hidden="true" />
                  )}
                </Button>
              )}
              <Button
                variant="icon"
                size="sm"
                onClick={onRegenerate}
                aria-label="Ulangi dengan jawaban baru"
                title="Ulangi dengan jawaban baru"
                className="border-transparent bg-transparent text-muted hover:bg-surface-2 hover:text-ink"
              >
                <RotateCcw size={12} aria-hidden="true" />
              </Button>
              <Button
                variant="icon"
                size="sm"
                onClick={() => onDrop(exchange)}
                aria-label="Hapus percakapan ini"
                title="Hapus percakapan ini"
                className="border-transparent bg-transparent text-muted hover:bg-surface-2 hover:text-danger"
              >
                <Trash2 size={12} aria-hidden="true" />
              </Button>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function Meta({ label, value }: { label: string; value: ReactNode }) {
  return (
    <span className="whitespace-nowrap">
      {label} <span className="text-muted tabular-nums">{value}</span>
    </span>
  );
}
