import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import PopoverPanel from "./popover-panel";

afterEach(cleanup);

function makeAnchor() {
  const trigger = document.createElement("button");
  document.body.appendChild(trigger);
  vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue({
    top: 10,
    bottom: 30,
    left: 10,
    right: 110,
    width: 100,
    height: 20,
    x: 10,
    y: 10,
    toJSON: () => ({}),
  } as DOMRect);
  return trigger;
}

describe("PopoverPanel", () => {
  it("renders in a portal and closes on Escape, returning focus", () => {
    const onClose = vi.fn();
    const trigger = makeAnchor();
    render(
      <PopoverPanel open anchor={trigger} label="Pemakaian tim-backend" onClose={onClose}>
        isi panel
      </PopoverPanel>,
    );
    const dialog = screen.getByRole("dialog", { name: "Pemakaian tim-backend" });
    expect(dialog.textContent).toContain("isi panel");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
  });

  it("closes on outside pointerdown but not inside the panel", () => {
    const onClose = vi.fn();
    const trigger = makeAnchor();
    render(
      <PopoverPanel open anchor={trigger} label="Pemakaian" onClose={onClose}>
        isi panel
      </PopoverPanel>,
    );
    fireEvent.pointerDown(screen.getByRole("dialog"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders nothing when closed", () => {
    render(
      <PopoverPanel open={false} anchor={null} label="Pemakaian" onClose={() => {}}>
        isi
      </PopoverPanel>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("repositions when the page scrolls", () => {
    const trigger = makeAnchor();
    render(
      <PopoverPanel open anchor={trigger} label="Pemakaian" onClose={() => {}}>
        isi
      </PopoverPanel>,
    );
    const before = screen.getByRole("dialog").style.left;
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue({
      top: 10,
      bottom: 30,
      left: 60,
      right: 160,
      width: 100,
      height: 20,
      x: 60,
      y: 10,
      toJSON: () => ({}),
    } as DOMRect);
    fireEvent.scroll(window);
    expect(screen.getByRole("dialog").style.left).not.toBe(before);
  });
});
