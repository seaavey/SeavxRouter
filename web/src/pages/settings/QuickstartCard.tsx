import { useState } from "react";
import { Copy } from "lucide-react";
import type { AdminStatus } from "@/lib/apiTypes";
import useSonner from "@/hooks/useSonner";
import { Button, Card } from "@/components/ui";
import cn from "@/lib/cn";

type SnippetKind = "openai" | "anthropic" | "responses";

/**
 * Copy-paste client snippets against this server's own origin, one per wire
 * format. The model placeholder is filled with the configured default model
 * when the server reports one.
 */
export default function QuickstartCard({ status }: { status: AdminStatus | undefined }) {
  const { toast } = useSonner();
  const [kind, setKind] = useState<SnippetKind>("openai");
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
      toast.success("Snippet disalin.");
    } catch {
      toast.error("Gagal menyalin snippet.");
    }
  };

  const tabs: { value: SnippetKind; label: string }[] = [
    { value: "openai", label: "OpenAI Chat" },
    { value: "anthropic", label: "Anthropic Messages" },
    { value: "responses", label: "OpenAI Responses" },
  ];

  return (
    <Card
      title="Quickstart API"
      subtitle={`Base URL panel ini: ${origin} — ganti placeholder kunci dan model`}
      actions={
        <Button variant="ghost" size="sm" onClick={() => void copy()}>
          <Copy size={13} aria-hidden="true" />
          Salin
        </Button>
      }
    >
      <div className="mb-2 flex gap-0.5 rounded-lg border border-border bg-surface p-0.5" role="group" aria-label="Format API">
        {tabs.map((tab) => (
          <button
            key={tab.value}
            onClick={() => setKind(tab.value)}
            aria-pressed={kind === tab.value}
            className={cn(
              "h-7 rounded-md px-2.5 text-[12px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
              kind === tab.value ? "bg-surface-2 text-ink" : "text-muted hover:text-ink",
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <pre className="overflow-x-auto rounded-lg border border-border bg-surface-2/50 px-3 py-2.5 font-mono text-[12px] leading-5 whitespace-pre">
        {snippets[kind]}
      </pre>
      <p className="mt-2 text-[12px] text-muted">
        Client lain (OpenCode, Codex, Claude Code) cukup diarahkan ke base
        URL yang sama dengan formatnya masing-masing.
      </p>
    </Card>
  );
}
