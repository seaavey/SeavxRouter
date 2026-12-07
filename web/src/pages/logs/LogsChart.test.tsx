import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { LogBucket } from "@/lib/apiTypes";
import LogsChart from "./LogsChart";

afterEach(() => {
  cleanup();
});

function bucket(
  start: string,
  overrides: Partial<LogBucket> = {},
): LogBucket {
  return {
    start,
    total: 0,
    successful: 0,
    client_errors: 0,
    server_errors: 0,
    other: 0,
    total_tokens: 0,
    avg_duration_ms: 0,
    ...overrides,
  };
}

describe("LogsChart", () => {
  it("renders stacked bars and the latency line for server buckets", () => {
    const buckets = [
      bucket("2026-12-07T10:00:00Z", {
        total: 3,
        successful: 1,
        client_errors: 1,
        server_errors: 1,
        avg_duration_ms: 200,
      }),
      bucket("2026-12-07T11:00:00Z", {
        total: 1,
        successful: 1,
        avg_duration_ms: 100,
      }),
      bucket("2026-12-07T12:00:00Z"),
    ];
    const { container } = render(<LogsChart buckets={buckets} />);

    expect(screen.getByText(/Tren request/)).toBeTruthy();
    // Tiga segmen status pada bucket pertama + satu pada bucket kedua.
    expect(container.querySelectorAll("rect")).toHaveLength(4);
    expect(container.querySelector("polyline")).toBeTruthy();
    expect(container.querySelector("svg")?.getAttribute("viewBox")).toBe(
      "0 0 720 168",
    );
  });

  it("toggles a status segment off via its legend chip", () => {
    const buckets = [
      bucket("2026-12-07T10:00:00Z", {
        total: 3,
        successful: 1,
        client_errors: 1,
        server_errors: 1,
        avg_duration_ms: 200,
      }),
    ];
    const { container } = render(<LogsChart buckets={buckets} />);
    expect(container.querySelectorAll("rect")).toHaveLength(3);

    fireEvent.click(screen.getByRole("button", { name: "5xx" }));
    expect(container.querySelectorAll("rect")).toHaveLength(2);
  });

  it("switches the overlay metric to error rate", () => {
    const buckets = [
      bucket("2026-12-07T10:00:00Z", {
        total: 3,
        successful: 1,
        client_errors: 1,
        server_errors: 1,
        avg_duration_ms: 200,
      }),
      bucket("2026-12-07T11:00:00Z", {
        total: 1,
        successful: 1,
        avg_duration_ms: 100,
      }),
    ];
    render(<LogsChart buckets={buckets} />);
    fireEvent.click(screen.getByRole("button", { name: "Error rate" }));
    // Sumbu kanan kini menampilkan error rate maksimum (2/3 ≈ 67%).
    expect(screen.getByText("67%")).toBeTruthy();
  });

  it("shows the bucket tooltip on hover", () => {
    const buckets = [
      bucket("2026-12-07T10:00:00Z", { total: 1, successful: 1, avg_duration_ms: 100 }),
      bucket("2026-12-07T11:00:00Z", { total: 2, successful: 2, avg_duration_ms: 150 }),
      bucket("2026-12-07T12:00:00Z", { total: 1, successful: 1, avg_duration_ms: 90 }),
    ];
    const { container } = render(<LogsChart buckets={buckets} />);
    const svg = container.querySelector("svg");
    if (!svg) throw new Error("svg not rendered");
    vi.spyOn(svg, "getBoundingClientRect").mockReturnValue({
      width: 720,
      height: 168,
      left: 0,
      top: 0,
      right: 720,
      bottom: 168,
      x: 0,
      y: 0,
    } as DOMRect);

    fireEvent.mouseMove(svg, { clientX: 360 });
    expect(screen.getByText(/7 Des 2026/)).toBeTruthy();
  });

  it("shows an empty note when there are no buckets", () => {
    render(<LogsChart buckets={[]} />);
    expect(screen.getByText(/Tidak ada data/)).toBeTruthy();
  });
});
