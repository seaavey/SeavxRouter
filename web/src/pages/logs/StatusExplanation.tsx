import { StatusDot, type Tone } from "@/components/ui/primitives";
import type { LogEntry } from "@/lib/apiTypes";
import cn from "@/lib/cn";
import { explainStatus } from "./statusExplain";

/**
 * Panel penjelasan status untuk request yang gagal (4xx/5xx): arti kode,
 * kemungkinan penyebab, fakta dari request ini, dan saran. Request sukses
 * tidak merender apa pun.
 */
export default function StatusExplanation({ detail }: { detail: LogEntry }) {
  const info = explainStatus(detail);
  if (!info) return null;

  const tone: Tone = info.klass === "server" ? "danger" : "warning";
  const panel =
    info.klass === "server"
      ? "border-danger/25 bg-danger-soft"
      : "border-warning/25 bg-warning-soft";

  return (
    <section
      aria-label="Penjelasan status"
      className={cn("rounded-lg border px-3 py-2.5 text-[13px]", panel)}
    >
      <div className="flex flex-wrap items-center gap-2">
        <StatusDot tone={tone} />
        <p className="font-medium text-ink">
          <span className="font-mono tabular-nums">{detail.status}</span>{" "}
          {info.reason}
        </p>
        <span className="text-[11.5px] text-muted">
          {info.klass === "server" ? "server error" : "client error"}
        </span>
      </div>
      <p className="mt-1 text-pretty text-muted">{info.summary}</p>

      <p className="mt-2.5 text-[11.5px] font-medium text-ink">
        Kemungkinan penyebab
      </p>
      <ul className="mt-1 space-y-0.5 text-[12px] text-muted">
        {info.causes.map((cause) => (
          <li key={cause} className="flex gap-2">
            <span aria-hidden="true" className="text-faint">
              ·
            </span>
            <span className="text-pretty">{cause}</span>
          </li>
        ))}
      </ul>

      {info.hints.length > 0 && (
        <div className="mt-2.5 rounded-md border border-border/60 bg-bg/40 px-2.5 py-1.5">
          <p className="text-[11.5px] font-medium text-ink">Dari request ini</p>
          <ul className="mt-0.5 space-y-0.5 text-[12px] text-muted">
            {info.hints.map((hint) => (
              <li key={hint} className="text-pretty">
                {hint}
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="mt-2.5 text-[12px] text-muted">
        <span className="font-medium text-ink">Saran</span> {info.advice}
      </p>
    </section>
  );
}
