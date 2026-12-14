import type { ButtonState } from "../ui/button.ts";

/** Send a press on the canvas through the same native button used for keyboard activation. */
export function createBoardPressTarget(
  canvas: HTMLCanvasElement,
  id: string,
  label: string,
  invalidate: () => void,
) {
  const events = new AbortController();
  let hovered = false;
  let pointerId: number | undefined;
  const button = document.createElement("button");
  button.className = "visually-hidden";
  button.dataset.componentId = id;
  button.setAttribute("aria-label", label);
  button.hidden = true;
  document.body.append(button);

  function release(): void {
    const previous = pointerId;
    pointerId = undefined;
    if (previous !== undefined && canvas.hasPointerCapture(previous))
      canvas.releasePointerCapture(previous);
  }
  button.addEventListener("focus", invalidate, { signal: events.signal });
  button.addEventListener("blur", invalidate, { signal: events.signal });
  window.addEventListener(
    "blur",
    () => {
      release();
      hovered = false;
      invalidate();
    },
    { signal: events.signal },
  );

  return {
    button,
    get pointerId() {
      return pointerId;
    },
    get appearance(): ButtonState {
      return {
        hovered,
        pressed:
          (hovered && pointerId !== undefined) || button.matches(":active"),
        disabled: button.disabled,
        focused: button.matches(":focus-visible"),
      };
    },
    clearHover() {
      hovered = false;
    },
    setVisible(visible: boolean) {
      button.hidden = !visible;
      if (!visible) {
        release();
        hovered = false;
        if (document.activeElement === button) button.blur();
      }
    },
    handlePointer(event: PointerEvent, over: boolean): boolean {
      if (pointerId !== undefined && event.pointerId !== pointerId) return true;
      hovered = over;
      const enabled = !button.hidden && !button.disabled;
      if (over || pointerId !== undefined)
        canvas.style.cursor = over && enabled ? "pointer" : "default";
      if (
        event.type === "pointerdown" &&
        over &&
        event.isPrimary &&
        event.button === 0
      ) {
        event.preventDefault();
        if (enabled) {
          pointerId = event.pointerId;
          canvas.setPointerCapture(pointerId);
        }
        return true;
      }
      if (pointerId === undefined) return over && event.type === "pointermove";
      if (
        event.type === "pointercancel" ||
        event.type === "lostpointercapture" ||
        (event.type === "pointermove" && !event.buttons)
      ) {
        release();
      } else if (event.type === "pointerup") {
        release();
        if (over && enabled) {
          button.focus({ preventScroll: true });
          button.click();
        }
      }
      return true;
    },
    destroy() {
      events.abort();
      release();
      button.remove();
    },
  };
}
