import { describe, expect, it, vi } from "vitest";
import type { PointerEvent as ReactPointerEvent } from "react";
import { startHorizontalDrag, startVerticalDrag } from "./pointerDrag";

const press = (clientX: number) =>
  ({ clientX, stopPropagation: vi.fn(), preventDefault: vi.fn() }) as unknown as ReactPointerEvent;

const move = (clientX: number, buttons: number) =>
  window.dispatchEvent(new PointerEvent("pointermove", { clientX, buttons }));

describe("startHorizontalDrag", () => {
  it("reports the distance from the press while the button is held", () => {
    const onMove = vi.fn();
    startHorizontalDrag(press(100), onMove);
    move(130, 1);
    expect(onMove).toHaveBeenCalledWith(30, expect.anything());
    window.dispatchEvent(new PointerEvent("pointerup"));
  });

  it("ends the gesture when the button was released outside the window", () => {
    const onMove = vi.fn();
    startHorizontalDrag(press(100), onMove);
    move(130, 1);
    move(200, 0); // plus de bouton enfoncé, aucun pointerup reçu
    move(250, 1);
    expect(onMove).toHaveBeenCalledTimes(1);
  });

  it("ends the gesture when the browser cancels it", () => {
    const onMove = vi.fn();
    startHorizontalDrag(press(100), onMove);
    window.dispatchEvent(new Event("pointercancel"));
    move(150, 1);
    expect(onMove).not.toHaveBeenCalled();
  });
});

const pressY = (clientY: number) =>
  ({ clientY, stopPropagation: vi.fn(), preventDefault: vi.fn() }) as unknown as ReactPointerEvent;

const moveY = (clientY: number, buttons: number) =>
  window.dispatchEvent(new PointerEvent("pointermove", { clientY, buttons }));

describe("startVerticalDrag", () => {
  it("reports the pointer height once the gesture passes the threshold, then ends as moved", () => {
    const onMove = vi.fn();
    const onEnd = vi.fn();
    startVerticalDrag(pressY(100), onMove, onEnd);
    moveY(102, 1); // sous le seuil : un clic
    expect(onMove).not.toHaveBeenCalled();
    moveY(160, 1);
    expect(onMove).toHaveBeenCalledWith(160);
    window.dispatchEvent(new PointerEvent("pointerup"));
    expect(onEnd).toHaveBeenCalledWith(true);
  });

  it("ends as a plain click when the pointer never moved enough", () => {
    const onEnd = vi.fn();
    startVerticalDrag(pressY(100), vi.fn(), onEnd);
    moveY(101, 1);
    window.dispatchEvent(new PointerEvent("pointerup"));
    expect(onEnd).toHaveBeenCalledWith(false);
  });

  it("ends when the button was released outside the window", () => {
    const onMove = vi.fn();
    const onEnd = vi.fn();
    startVerticalDrag(pressY(100), onMove, onEnd);
    moveY(150, 1);
    moveY(200, 0);
    expect(onEnd).toHaveBeenCalledWith(true);
    moveY(250, 1);
    expect(onMove).toHaveBeenCalledTimes(1);
  });
});
