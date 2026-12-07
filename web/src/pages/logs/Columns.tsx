import { useMemo } from "react";
import { createColumnHelper } from "@tanstack/react-table";
import type { LogEntry } from "@/lib/api";
import {
  StatusPill,
  fmtDuration,
  fmtNum,
  fmtTime,
} from "@/components/ui";

const columnHelper = createColumnHelper<LogEntry>();

/** Kolom tabel Logs. */
export default function useLogColumns() {
  return useMemo(
    () => [
      columnHelper.accessor("timestamp", {
        header: "Waktu",
        cell: (info) => (
          <span className="whitespace-nowrap text-[12px] text-muted tabular-nums">
            {fmtTime(info.getValue())}
          </span>
        ),
      }),
      columnHelper.accessor("id", {
        header: "Request ID",
        cell: (info) => (
          <span
            className="block max-w-[120px] truncate font-mono text-[11.5px] text-muted"
            title={info.getValue()}
          >
            {info.getValue().replace(/^req_/, "").slice(0, 12) || "—"}
          </span>
        ),
      }),
      columnHelper.accessor("provider", {
        header: "Provider",
        cell: (info) => (
          <span className="font-mono text-[11.5px]">
            {info.getValue() || "—"}
          </span>
        ),
      }),
      columnHelper.accessor("model", {
        header: "Model",
        cell: (info) => (
          <span
            className="block max-w-[200px] truncate font-mono text-[11.5px]"
            title={info.getValue()}
          >
            {info.getValue() || "—"}
          </span>
        ),
      }),
      columnHelper.accessor("status", {
        header: "Status",
        cell: (info) => <StatusPill status={info.getValue()} />,
      }),
      columnHelper.accessor("duration_ms", {
        header: "Latency",
        cell: (info) => (
          <span className="font-mono text-[11.5px] tabular-nums">
            {fmtDuration(info.getValue())}
          </span>
        ),
      }),
      columnHelper.accessor((l) => l.usage?.total_tokens ?? 0, {
        id: "tokens",
        header: "Token",
        cell: (info) => (
          <span className="font-mono text-[11.5px] tabular-nums">
            {fmtNum(info.getValue())}
          </span>
        ),
      }),
    ],
    [],
  );
}
