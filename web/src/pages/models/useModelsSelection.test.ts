import { describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import useModelsSelection from "./useModelsSelection";
import type { AdminModel } from "@/lib/apiTypes";

const model = (id: string, extra: Partial<AdminModel> = {}): AdminModel => ({
  id,
  hidden: false,
  ...extra,
});

const models = [
  model("a/1"),
  model("a/2", { hidden: true }),
  model("b/3"),
  model("combo/x"),
];

// The hook renders toasts through the Sonner context and reads the query
// client; pure selection never triggers a request, so stubs are enough.
vi.mock("@/hooks/useSonner", () => ({
  default: () => ({ toast: { success: vi.fn(), error: vi.fn() } }),
}));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient();
  return createElement(QueryClientProvider, { client }, children);
}

describe("useModelsSelection", () => {
  it("tracks selected/visible/hidden and never selects combo rows", () => {
    const { result } = renderHook(() => useModelsSelection(models, models), { wrapper });

    act(() => result.current.toggleSelected("a/1", true));
    act(() => result.current.toggleSelected("a/2", true));
    expect(result.current.selectedModels.map((m) => m.id)).toEqual(["a/1", "a/2"]);
    expect(result.current.selectedVisible.map((m) => m.id)).toEqual(["a/1"]);
    expect(result.current.selectedHidden.map((m) => m.id)).toEqual(["a/2"]);

    act(() => result.current.toggleAllFiltered());
    // Select-all adds every selectable row, but not combo/x.
    expect(result.current.selectedIds.has("combo/x")).toBe(false);
    expect(result.current.allFilteredSelected).toBe(true);

    act(() => result.current.toggleAllFiltered());
    expect(result.current.selectedIds.size).toBe(0);
    expect(result.current.allFilteredSelected).toBe(false);
  });

  it("reports partial group selection and toggles a group on and off", () => {
    const { result } = renderHook(() => useModelsSelection(models, models), { wrapper });
    const groupA = models.filter((m) => m.id.startsWith("a/"));

    act(() => result.current.toggleSelected("a/1", true));
    expect(result.current.groupSelection(groupA)).toMatchObject({ all: false, some: true });

    act(() => result.current.groupSelection(groupA).toggle(true));
    expect(result.current.groupSelection(groupA)).toMatchObject({ all: true, some: false });

    act(() => result.current.groupSelection(groupA).toggle(false));
    expect(result.current.groupSelection(groupA)).toMatchObject({ all: false, some: false });
  });
});
