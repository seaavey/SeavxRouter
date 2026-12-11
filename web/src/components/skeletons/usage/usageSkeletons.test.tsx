import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import UsagePageSkeleton from "./UsagePageSkeleton";
import UsageStatsSkeleton from "./UsageStatsSkeleton";
import UsageBreakdownSkeleton from "./UsageBreakdownSkeleton";
import ChartFiguresSkeleton from "./ChartFiguresSkeleton";

// Kerangka halaman harus meniru layout aslinya: jumlah blok dan tinggi area
// grafik sama, kalau tidak kartu meloncat saat data tiba.

function heights(container: HTMLElement): number[] {
  return Array.from(container.querySelectorAll<HTMLElement>("[style]"))
    .map((el) => parseFloat(el.style.height))
    .filter((h) => Number.isFinite(h));
}

describe("usage skeletons", () => {
  it("UsageStatsSkeleton renders four KPI cards", () => {
    const { container } = render(<UsageStatsSkeleton />);
    expect(container.querySelectorAll(".rounded-xl")).toHaveLength(4);
  });

  it("ChartFiguresSkeleton keeps the real chart heights (180 then 150)", () => {
    const { container } = render(<ChartFiguresSkeleton />);
    expect(heights(container)).toEqual([180, 150, 150]);
    expect(container.querySelectorAll("figure")).toHaveLength(3);
  });

  it("UsageBreakdownSkeleton mirrors the table shape: header, rows, footer", () => {
    const { container } = render(<UsageBreakdownSkeleton rows={6} />);
    expect(container.querySelectorAll("thead th")).toHaveLength(9);
    expect(container.querySelectorAll("tbody tr")).toHaveLength(6);
    expect(container.querySelectorAll("tbody tr:first-child td")).toHaveLength(
      9,
    );
    expect(container.querySelectorAll("tfoot td")).toHaveLength(9);
  });

  it("UsagePageSkeleton stacks trend card then breakdown card", () => {
    const { container } = render(<UsagePageSkeleton />);
    expect(container.querySelectorAll("figure")).toHaveLength(3);
    expect(container.querySelectorAll("table")).toHaveLength(1);
  });
});
