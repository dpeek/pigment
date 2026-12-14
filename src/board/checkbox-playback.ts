import type { CheckboxComponentNode } from "../scene.ts";
import type { CheckboxState } from "../ui/checkbox.ts";
import { mountBoardCheckbox } from "./effect-fields.ts";

/** The authored default seeds a checkbox each time a viewer opens. */
export function createCheckboxPlayback(
  canvas: HTMLCanvasElement,
  node: CheckboxComponentNode,
  invalidate: () => void,
) {
  const { props } = node;
  const events = new AbortController();
  let hovered = false;
  let pointerId: number | undefined;
  const button = document.createElement("button");
  button.className = "visually-hidden";
  button.dataset.componentId = node.id;
  button.setAttribute("aria-label", props.label);
  button.hidden = true;
  const runtime = mountBoardCheckbox(
    button,
    props.initialChecked ?? false,
    !!props.disabled,
    invalidate,
  );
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
    component: "checkbox" as const,
    configuration: JSON.stringify(props),
    get pointerId() {
      return pointerId;
    },
    get appearance(): CheckboxState {
      return {
        checked: runtime.root.model()!.checked,
        hovered,
        pressed: hovered && pointerId !== undefined,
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
      runtime.destroy();
      button.remove();
    },
  };
}
