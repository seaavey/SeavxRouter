import { memo, useState, type ReactNode } from "react";
import { Check, ChevronDown, Copy } from "lucide-react";
import cn from "@/lib/cn";
import { Button } from "@/components/ui";

// ---------------------------------------------------------------------------
// Rendering jawaban model tanpa dependency markdown: fenced code, heading,
// list, dan paragraf dengan inline code / bold / italic / link. Selama stream
// berjalan teks mungkin belum lengkap, jadi blok yang belum tertutup tetap
// dirender sebagai bagian terakhir (bukan dibuang).
// ---------------------------------------------------------------------------

type Block =
  | { kind: "code"; lang: string; text: string }
  | { kind: "heading"; level: number; text: string }
  | { kind: "list"; ordered: boolean; start: number; items: string[] }
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "quote"; text: string }
  | { kind: "rule" }
  | { kind: "paragraph"; text: string };

/** Split a table row on unescaped pipes, trimming each cell. */
function splitRow(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "\\" && line[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (ch === "|") {
      cells.push(cell);
      cell = "";
    } else {
      cell += ch;
    }
  }
  cells.push(cell);
  // A leading/trailing pipe produces empty edge cells.
  if (cells.length && cells[0].trim() === "") cells.shift();
  if (cells.length && cells[cells.length - 1].trim() === "") cells.pop();
  return cells.map((c) => c.trim());
}

/** `| a | b |` + `| --- | :-: |` is a table; the separator row is required. */
function isTableSeparator(line: string): boolean {
  const cells = splitRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

export function parseBlocks(source: string): Block[] {
  const lines = source.split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; start: number; items: string[] } | null = null;

  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push({ kind: "paragraph", text: paragraph.join("\n") });
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list) {
      blocks.push({
        kind: "list",
        ordered: list.ordered,
        start: list.start,
        items: list.items,
      });
      list = null;
    }
  };
  const flushAll = () => {
    flushParagraph();
    flushList();
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    const fence = line.match(/^\s*```(\S*)\s*$/);
    if (fence) {
      flushAll();
      const lang = fence[1];
      const code: string[] = [];
      i++;
      // An unterminated fence (still streaming) runs to the end.
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        code.push(lines[i]);
        i++;
      }
      blocks.push({ kind: "code", lang, text: code.join("\n") });
      continue;
    }

    if (!line.trim()) {
      flushAll();
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flushAll();
      blocks.push({
        kind: "heading",
        level: Math.min(heading[1].length, 4),
        text: heading[2],
      });
      continue;
    }

    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line) && !line.includes("|")) {
      flushAll();
      blocks.push({ kind: "rule" });
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      flushAll();
      blocks.push({ kind: "quote", text: line.replace(/^\s*>\s?/, "") });
      continue;
    }

    // A table starts at a pipe row whose next line is the `---` separator.
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      !isTableSeparator(line) &&
      isTableSeparator(lines[i + 1])
    ) {
      flushAll();
      const head = splitRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      i--;
      blocks.push({ kind: "table", head, rows });
      continue;
    }

    const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
    const ordered = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
    if (bullet || ordered) {
      flushParagraph();
      const isOrdered = Boolean(ordered);
      if (!list || list.ordered !== isOrdered) {
        flushList();
        list = {
          ordered: isOrdered,
          start: ordered ? Number(ordered[1]) : 1,
          items: [],
        };
      }
      list.items.push(bullet ? bullet[1] : ordered![2]);
      continue;
    }

    // Continuation of the open list item (indented, not a new bullet).
    if (list && /^\s{2,}\S/.test(line)) {
      list.items[list.items.length - 1] += ` ${line.trim()}`;
      continue;
    }

    flushList();
    paragraph.push(line);
  }
  flushAll();
  return blocks;
}

// Inline: `code`, **bold**, *italic*, [label](url). Built as React nodes, so
// nothing is ever injected as raw HTML.
const INLINE = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\n]+\*)|(\[[^\]]+\]\([^)\s]+\))/g;

function renderInline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    const index = match.index ?? 0;
    if (index > last) out.push(text.slice(last, index));
    const token = match[0];
    if (token.startsWith("`")) {
      out.push(
        <code
          key={index}
          className="rounded-[4px] border border-border bg-surface-2 px-1 py-px font-mono text-[12px]"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("**")) {
      out.push(
        <strong key={index} className="font-medium text-ink">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("[")) {
      const link = token.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
      const href = link?.[2] ?? "";
      out.push(
        /^https?:\/\//.test(href) ? (
          <a
            key={index}
            href={href}
            target="_blank"
            rel="noreferrer"
            className="text-accent underline underline-offset-2 hover:text-accent-hover"
          >
            {link?.[1]}
          </a>
        ) : (
          token
        ),
      );
    } else {
      out.push(
        <em key={index} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    }
    last = index + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable (insecure context): the text stays selectable.
    }
  };
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface-2/50">
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-1.5">
        <span className="font-mono text-[11px] text-faint">{lang || "code"}</span>
        <Button
          variant="icon"
          size="sm"
          onClick={() => void copy()}
          aria-label={copied ? "Tersalin" : "Salin kode"}
          title={copied ? "Tersalin" : "Salin kode"}
          className="border-transparent bg-transparent text-muted hover:bg-surface-2 hover:text-ink"
        >
          {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
        </Button>
      </div>
      <pre
        tabIndex={0}
        className="overflow-x-auto px-3 py-2.5 font-mono text-[12.5px] leading-relaxed"
      >
        {text}
      </pre>
    </div>
  );
}

/**
 * Renders an assistant answer: markdown-lite blocks, memoized so streamed
 * updates only re-parse the turn that changed.
 */
const Markdown = memo(function Markdown({ text }: { text: string }) {
  const blocks = parseBlocks(text);
  return (
    <div className="space-y-2.5 text-[13px] leading-relaxed break-words">
      {blocks.map((block, i) => {
        switch (block.kind) {
          case "code":
            return <CodeBlock key={i} lang={block.lang} text={block.text} />;
          case "heading":
            return (
              <p
                key={i}
                className={cn(
                  "font-medium text-ink",
                  block.level <= 2 ? "text-[14px]" : "text-[13px]",
                )}
              >
                {renderInline(block.text)}
              </p>
            );
          case "list": {
            const Tag = block.ordered ? "ol" : "ul";
            return (
              <Tag
                key={i}
                start={block.ordered && block.start !== 1 ? block.start : undefined}
                className={cn(
                  "space-y-1 pl-5",
                  block.ordered ? "list-decimal" : "list-disc",
                  "marker:text-faint",
                )}
              >
                {block.items.map((item, j) => (
                  <li key={j}>{renderInline(item)}</li>
                ))}
              </Tag>
            );
          }
          case "table":
            return (
              <div key={i} className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full border-collapse text-[12.5px]">
                  <thead>
                    <tr className="bg-surface-2/60">
                      {block.head.map((cell, j) => (
                        <th
                          key={j}
                          className="border-b border-border px-2.5 py-1.5 text-left font-medium text-ink"
                        >
                          {renderInline(cell)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, r) => (
                      <tr key={r} className="border-b border-border last:border-0">
                        {block.head.map((_, c) => (
                          <td key={c} className="px-2.5 py-1.5 align-top">
                            {renderInline(row[c] ?? "")}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case "quote":
            return (
              <p key={i} className="border-l-2 border-border pl-3 text-muted">
                {renderInline(block.text)}
              </p>
            );
          case "rule":
            return <hr key={i} className="border-border" />;
          case "paragraph":
            return (
              <p key={i} className="whitespace-pre-wrap">
                {renderInline(block.text)}
              </p>
            );
        }
      })}
    </div>
  );
});

/**
 * Long reasoning text starts collapsed (it is not the answer), with the
 * toggle keeping its own state per turn.
 */
export function ThinkingBlock({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg border border-border bg-surface-2/30">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 rounded-lg px-3 py-2 text-left text-[12px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        <ChevronDown
          size={13}
          aria-hidden="true"
          className={cn("transition-transform", open && "rotate-180")}
        />
        Reasoning
        <span className="ml-auto font-mono text-[11px] text-faint tabular-nums">
          {text.length.toLocaleString("id-ID")} char
        </span>
      </button>
      {open && (
        <pre className="max-h-64 overflow-auto border-t border-border px-3 py-2 font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-words text-muted">
          {text}
        </pre>
      )}
    </div>
  );
}

export default Markdown;
