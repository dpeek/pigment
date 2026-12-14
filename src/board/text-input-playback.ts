import {
  invert,
  transformPoint,
  type Affine2D,
  type Point,
} from "../core/geometry.ts";
import { graphemes } from "../core/text-segments.ts";
import { lineCaretStops } from "../core/text-selection.ts";
import { fieldShowsLabel } from "../field-component.ts";
import type { FieldComponentNode, TextInputComponentNode } from "../scene.ts";
import {
  BOARD_INPUT_PADDING,
  boardInputFont,
  type BoardTextInputAppearance,
} from "../ui/board-text-input.ts";
import { trackInputDraft, type InputDraft } from "../ui/input-value.ts";
import { measureText, shapeUiLabel } from "../ui/text.ts";
import { mountBoardTextInput } from "./effect-fields.ts";

function displayValue(value: string, password: boolean) {
  const offsets = [
    ...Array.from(graphemes.segment(value), ({ index }) => index),
    value.length,
  ];
  return { text: password ? "•".repeat(offsets.length - 1) : value, offsets };
}

function maskDraft(draft: InputDraft, offsets: readonly number[]): InputDraft {
  const at = (offset: number) => {
    const index = offsets.findIndex((boundary) => boundary >= offset);
    return index < 0 ? offsets.length - 1 : index;
  };
  return {
    ...draft,
    start: at(draft.start),
    end: at(draft.end),
    composition: draft.composition && {
      start: at(draft.composition.start),
      end: at(draft.composition.end),
    },
  };
}

/** The native input handles text entry, selection and IME for the Effect UI playback model. */
export function createTextInputPlayback(
  canvas: HTMLCanvasElement,
  node: TextInputComponentNode | FieldComponentNode,
  invalidate: () => void,
) {
  const events = new AbortController();
  const { signal } = events;
  const props =
    node.component === "field" ? node.props.control.props : node.props;
  const showLabel = node.component === "field" && fieldShowsLabel(node.props);
  const password = props.mode === "password";
  const input = document.createElement("input");
  input.type = password ? "password" : "text";
  input.inputMode = props.mode === "email" ? "email" : "text";
  input.autocomplete = "off";
  input.autocapitalize = "none";
  input.spellcheck = false;
  input.className = "scene-text-input board-text-input";
  input.dataset.componentId = node.id;
  if (!showLabel) input.setAttribute("aria-label", props.label);
  input.hidden = true;
  const group =
    node.component === "field" ? document.createElement("div") : undefined;
  const label = showLabel ? document.createElement("label") : undefined;
  if (label) {
    label.className = "visually-hidden";
    label.textContent = props.label;
    group!.append(label);
  }
  group?.append(input);
  const runtime = mountBoardTextInput(
    input,
    !!props.disabled,
    invalidate,
    group && { div: group, label },
  );
  document.body.append(group ?? input);
  const tracking = trackInputDraft(input, signal);
  let inverse: Affine2D | null = null;
  let placementKey = "";
  let drag:
    { id: number; anchor: number; touch: boolean; label: boolean } | undefined;

  for (const type of [
    "focus",
    "blur",
    "select",
    "compositionstart",
    "compositionupdate",
    "compositionend",
  ]) {
    input.addEventListener(type, invalidate, { signal });
  }
  input.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || event.isComposing || tracking.composing)
        return;
      event.preventDefault();
      event.stopPropagation();
      canvas.focus({ preventScroll: true });
    },
    { signal },
  );
  window.addEventListener("blur", release, { signal });

  function release(): void {
    const id = drag?.id;
    drag = undefined;
    if (id !== undefined && canvas.hasPointerCapture(id))
      canvas.releasePointerCapture(id);
  }

  function caretAt(point: Point): number {
    const { value } = runtime.root.model()!;
    if (!inverse || !value) return value.length;
    const { text, offsets } = displayValue(value, password);
    const font = boardInputFont();
    const positions = password ? offsets.map((_, index) => index) : offsets;
    const run = shapeUiLabel(text, font);
    const carets = run
      ? lineCaretStops(positions, 0, positions.length - 1, run)
      : positions.map((offset) => ({
          offset,
          x: measureText(text.slice(0, offset), font),
        }));
    const x =
      transformPoint(inverse, point).x +
      (input.scrollLeft || 0) -
      BOARD_INPUT_PADDING;
    const nearest = carets.reduce((best, stop) =>
      Math.abs(stop.x - x) < Math.abs(best.x - x) ? stop : best,
    );
    return password ? offsets[nearest.offset] : nearest.offset;
  }

  function select(anchor: number, focus = anchor): void {
    input.setSelectionRange(
      Math.min(anchor, focus),
      Math.max(anchor, focus),
      anchor <= focus ? "forward" : "backward",
    );
    invalidate();
  }

  return {
    component: node.component,
    configuration: JSON.stringify(node.props),
    get pointerId() {
      return drag?.id;
    },
    get appearance(): BoardTextInputAppearance {
      const { text, offsets } = displayValue(
        runtime.root.model()!.value,
        password,
      );
      const draft =
        document.activeElement === input && !input.disabled
          ? tracking.read()
          : undefined;
      return {
        text,
        draft: draft && password ? maskDraft(draft, offsets) : draft,
      };
    },
    update(
      width: number,
      height: number,
      transform: Affine2D,
      visible: boolean,
    ): void {
      const { a, b, c, d, tx, ty } = transform;
      inverse = invert(transform);
      input.hidden = !visible || !inverse;
      if (input.hidden) {
        release();
        if (document.activeElement === input) input.blur();
      }
      if (input.hidden) return;
      const font = boardInputFont();
      const matrix = `matrix(${a}, ${b}, ${c}, ${d}, ${tx}, ${ty})`;
      const key = JSON.stringify([matrix, width, height, font]);
      if (placementKey === key) return;
      placementKey = key;
      Object.assign(input.style, {
        width: `${width}px`,
        height: `${height}px`,
        transform: matrix,
        font,
        padding: `0 ${BOARD_INPUT_PADDING}px`,
      });
    },
    handlePointer(event: PointerEvent, point: Point, over: boolean): boolean {
      if (drag && event.pointerId !== drag.id) return true;
      const enabled = !input.hidden && !input.disabled;
      const overLabel = Boolean(
        showLabel && inverse && transformPoint(inverse, point).y < 0,
      );
      if (over)
        canvas.style.cursor = enabled
          ? overLabel
            ? "pointer"
            : "text"
          : "default";
      if (
        event.type === "pointerdown" &&
        over &&
        event.isPrimary &&
        event.button === 0
      ) {
        event.preventDefault();
        if (enabled && !tracking.composing) {
          const anchor =
            event.shiftKey && document.activeElement === input
              ? tracking.read().start
              : caretAt(point);
          drag = {
            id: event.pointerId,
            anchor,
            touch: event.pointerType === "touch",
            label: overLabel,
          };
          canvas.setPointerCapture(event.pointerId);
          if (!drag.touch && !drag.label) {
            input.focus({ preventScroll: true });
            select(anchor, event.shiftKey ? caretAt(point) : anchor);
          }
        }
        return true;
      }
      if (!drag) return over && event.type === "pointermove";
      if (event.type === "pointerup") {
        if (drag.label) {
          if (over && overLabel && enabled)
            input.focus({ preventScroll: true });
        } else if (drag.touch && over) {
          input.focus({ preventScroll: true });
          select(caretAt(point));
        } else if (!drag.touch) select(drag.anchor, caretAt(point));
        release();
      } else if (
        event.type === "pointercancel" ||
        event.type === "lostpointercapture" ||
        !event.buttons
      ) {
        release();
      } else if (event.type === "pointermove" && !drag.touch && !drag.label)
        select(drag.anchor, caretAt(point));
      return true;
    },
    destroy() {
      events.abort();
      release();
      runtime.destroy();
      (group ?? input).remove();
    },
  };
}
