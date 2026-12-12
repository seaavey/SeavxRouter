import { useState } from "react";
import { Check, Copy } from "lucide-react";
import type { AdminStatus } from "@/lib/apiTypes";
import useSonner from "@/hooks/useSonner";
import cn from "@/lib/cn";

type SnippetKind = "openai" | "anthropic" | "responses";

const TABS: { value: SnippetKind; label: string }[] = [
  { value: "openai", label: "OpenAI Chat" },
  { value: "anthropic", label: "Anthropic Messages" },
  { value: "responses", label: "OpenAI Responses" },
];

/**
 * Copy-paste client snippets against this server's own origin, one per
 * wire format. The block is styled as a terminal: quiet format tabs in
 * the header, one copy action on the whole snippet, no line numbers. The
 * model placeholder is filled with the configured default model when the
 * server reports one.
 */
export default function QuickstartCard({ status }: { status: AdminStatus | undefined }) {
  const { toast } = useSonner();
  const [kind, setKind] = useState<SnippetKind>("openai");
  const [copied, setCopied] = useState(false);
  const origin = typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:20128";
  const model = status?.config?.default_model || "<provider>/<model>";

  const snippets: Record<SnippetKind, string> = {
    openai: `curl -s ${origin}/v1/chat/completions \\
  -H "Authorization: Bearer <master-at-atau-key-tenant>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${model}",
    "messages": [{"role": "user", "content": "Halo"}]
  }'`,
    anthropic: `curl -s ${origin}/v1/messages \\
  -H "x-api-key: <master-at-atau-key-tenant>" \\
  -H "anthropic-version: 2023-06-01" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${model}",
    "max_tokens": 256,
    "messages": [{"role": "user", "content": "Halo"}]
  }'`,
    responses: `curl -s ${origin}/v1/responses \\
  -H "Authorization: Bearer <master-at-atau-key-tenant>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${model}",
    "input": "Halo"
  }'`,
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(snippets[kind]);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
      toast.success("Snippet disalin.");
    } catch {
      toast.error("Gagal menyalin snippet.");
    }
  };

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="flex items-center gap-3">
          <p className="text-[13px] font-semibold text-ink">Quickstart API</p>
          <div className="flex items-center gap-0.5" role="tablist" aria-label="Format API">
            {TABS.map((tab) => (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={kind === tab.value}
                onClick={() => setKind(tab.value)}
                className={cn(
                  "h-7 rounded-md px-2 text-[12px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                  kind === tab.value
                    ? "bg-surface-2 text-ink"
                    : "text-muted hover:text-ink",
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
        <button
          type="button"
          onClick={() => void copy()}
          className="flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          {copied ? (
            <Check size={13} aria-hidden="true" className="text-success" />
          ) : (
            <Copy size={13} aria-hidden="true" />
          )}
          {copied ? "Tersalin" : "Salin"}
        </button>
      </div>

      <div className="bg-surface-2/40 px-4 py-3">
        <p className="font-mono text-[11.5px] text-faint">
          <span className="text-muted">base url</span> {origin}
        </p>
        <pre className="mt-2 overflow-x-auto font-mono text-[12px] leading-5 whitespace-pre text-ink">
          {snippets[kind]}
        </pre>
      </div>

      <p className="border-t border-border px-4 py-2.5 text-[12px] text-muted">
        Client lain (OpenCode, Codex, Claude Code) cukup diarahkan ke base URL
        yang sama dengan formatnya masing-masing.
      </p>
    </div>
  );
}
