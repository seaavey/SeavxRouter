import type { SSEStatus } from "@/hooks/useSSE";
import { StatusDot, type Tone } from "@/components/ui";

const LABELS: Record<SSEStatus, string> = {
  idle: "Live berhenti",
  connecting: "Menyambung live…",
  open: "Live",
  retrying: "Menyambung ulang…",
  error: "Live terputus",
};

function tone(status: SSEStatus): Tone {
  if (status === "open") return "success";
  if (status === "error") return "danger";
  if (status === "retrying") return "warning";
  return "neutral";
}

/**
 * Status live-tail SSE halaman Logs dan Usage: teks + titik berwarna, tanpa
 * animasi berdenyut. Keadaan diam dibedakan dari yang hidup oleh warna dan
 * kata, bukan animasi.
 */
export default function LiveStatus({
  status,
  count,
}: {
  status: SSEStatus;
  /** Jumlah entri live yang sudah diterima pada sesi ini. */
  count?: number;
}) {
  return (
    <span
      className="inline-flex items-center gap-1.5 text-[12px] text-muted"
      role="status"
      aria-label={`Status live: ${LABELS[status]}`}
    >
      <StatusDot tone={tone(status)} />
      <span>{LABELS[status]}</span>
      {count !== undefined && count > 0 && (
        <span className="font-mono text-[11px] tabular-nums text-faint">
          +{count}
        </span>
      )}
    </span>
  );
}
