import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import {
  createColumnHelper,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import type { LogEntry } from "@/lib/apiTypes";
import LogsTable from "./LogsTable";

afterEach(cleanup);

const columnHelper = createColumnHelper<LogEntry>();

function entry(id: string): LogEntry {
  return {
    id,
    timestamp: "2026-12-13T03:04:05Z",
    endpoint: "chat",
    provider: "codex",
    model: "gpt-5",
    account: "",
    user: "alice",
    status: 200,
    duration_ms: 120,
    stream: false,
    usage: {
      prompt_tokens: 1,
      completion_tokens: 1,
      thinking_tokens: 0,
      cached_tokens: 0,
      total_tokens: 2,
    },
  };
}

function Harness({ rows }: { rows: LogEntry[] }) {
  const table = useReactTable({
    data: rows,
    columns: [
      columnHelper.accessor("id", { header: "Request ID" }),
      columnHelper.accessor("provider", { header: "Provider" }),
    ],
    getRowId: (row) => row.id,
    getCoreRowModel: getCoreRowModel(),
  });
  return (
    <LogsTable
      table={table}
      columnCount={2}
      total={rows.length}
      onRowClick={() => {}}
    />
  );
}

describe("LogsTable", () => {
  it("marks only the rows that arrive later with the enter animation", () => {
    const { rerender } = render(<Harness rows={[entry("a")]} />);
    expect(document.querySelectorAll("tr.animate-row-enter")).toHaveLength(0);

    rerender(<Harness rows={[entry("b"), entry("a")]} />);
    const animated = document.querySelectorAll("tr.animate-row-enter");
    expect(animated).toHaveLength(1);
    expect(animated[0].textContent).toContain("b");
  });

  it("renders the empty row when the page has no entries", () => {
    render(<Harness rows={[]} />);
    expect(screen.getByText("Tidak ada entri pada halaman ini.")).toBeTruthy();
  });
});
