import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import useActiveSection from "./useActiveSection";

const IDS = ["a", "b", "c"] as const;

/** Mount one element per id whose top can be moved between assertions. */
function mountSections(tops: Record<string, number>) {
  const els = new Map<string, HTMLElement>();
  for (const id of IDS) {
    const el = document.createElement("section");
    el.id = id;
    el.getBoundingClientRect = () =>
      ({ top: tops[id], bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    document.body.appendChild(el);
    els.set(id, el);
  }
  return { els, tops };
}

describe("useActiveSection", () => {
  beforeEach(() => {
    // Run the rAF-throttled measure synchronously. The token stays 0 so
    // the hook's "already scheduled" guard does not latch between
    // dispatches (a real rAF is async and resets it by running later).
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {});
  });

  afterEach(() => {
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  it("starts on the first section", () => {
    mountSections({ a: 10, b: 400, c: 800 });
    const { result } = renderHook(() => useActiveSection(IDS));
    expect(result.current).toBe("a");
  });

  it("follows the section that passed the reading line", () => {
    const { tops } = mountSections({ a: -500, b: 200, c: 600 });
    const { result } = renderHook(() => useActiveSection(IDS));
    expect(result.current).toBe("a");

    tops.b = -10;
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    expect(result.current).toBe("b");

    tops.c = -100;
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    expect(result.current).toBe("c");
  });

  it("keeps the last section active at the bottom of a scrollable page", () => {
    mountSections({ a: -2000, b: -1000, c: -100 });
    Object.defineProperty(document.documentElement, "scrollHeight", {
      configurable: true,
      value: 2000,
    });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
    Object.defineProperty(window, "scrollY", { configurable: true, value: 1200 });

    const { result } = renderHook(() => useActiveSection(IDS));
    expect(result.current).toBe("c");
  });
});
