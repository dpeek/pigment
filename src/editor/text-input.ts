import { cameraTransform, screenToWorld } from "../core/camera";
import type { Camera } from "../core/camera";
import {
  compose,
  IDENTITY,
  invert,
  transformPoint,
  translation,
  type Point,
  type Rect,
} from "../core/geometry";
import { TextEditingModel } from "../core/text-editing";
import {
  hitParagraphCaret,
  hitTextUnit,
  paragraphSelectionRects,
  type TextSelection,
} from "../core/text-selection";
import { fontForFamily, normalizeFontWeight, resolveFontFamily } from "../font";
import { themeColor } from "../theme";
import type { UiLayer, UiRect } from "../ui";
import type { FrameNode, TextNode } from "../scene";
import { bindTextInput } from "../text-input-adapter";
import {
  getTextLineHeight,
  layoutOutlineText,
  styleTextBox,
} from "../text-layout";
import { hitTestNode } from "./geometry";

export function openTextInput(
  surface: HTMLElement,
  node: TextNode,
  camera: Camera,
  clipFrames: readonly FrameNode[],
  preview: (text: string, composition?: string) => void,
  finish: (commit: boolean) => void,
  initialParagraph = layoutOutlineText(node)?.paragraph,
  invalidate?: () => void,
) {
  const events = new AbortController();
  const input = document.createElement("textarea");
  input.className = "scene-text-input";
  input.setAttribute("aria-label", "Edit text layer");
  input.spellcheck = false;
  input.wrap = "off";
  let paragraph = initialParagraph;
  let display = { node, camera, clips: clipFrames };
  let transform = IDENTITY;
  let drag:
    | {
        id: number;
        extend: boolean;
        unit?: "word" | "paragraph";
        initial?: TextSelection;
      }
    | undefined;
  const model = new TextEditingModel(node.text.replace(/\r\n?/g, "\n"));
  model.run({ type: "selectAll" });
  const adapter = bindTextInput(
    input,
    model,
    {
      mac: /Mac|iPhone|iPad|iPod/.test(navigator.platform),
      isFocused: () => document.activeElement === input,
      paragraph: () => paragraph,
      pageLines: (layout) =>
        Math.min(
          layout.lines.length,
          Math.max(
            1,
            Math.floor(
              surface.clientHeight /
                (Math.max(1, layout.lineHeight) *
                  Math.hypot(transform.c, transform.d)),
            ),
          ),
        ),
      onChange() {
        preview(model.text, adapter.composition?.text);
        positionInput();
        invalidate?.();
      },
    },
    events.signal,
  );

  const selection = () => adapter.composition?.selection ?? model.selection;
  const caretWidth = () =>
    1.5 / Math.max(0.001, Math.hypot(transform.a, transform.b));
  function caretRect() {
    if (!paragraph) return;
    const { focus } = selection();
    return paragraphSelectionRects(paragraph, { anchor: focus, focus })[0];
  }

  function positionInput(): void {
    const caret = caretRect();
    const at = compose(transform, translation(caret?.x ?? 0, caret?.y ?? 0));
    // Keep the native input focused at the visual caret for IME candidate placement.
    input.style.transform = `matrix(${at.a}, ${at.b}, ${at.c}, ${at.d}, ${at.tx}, ${at.ty})`;
    input.style.width = `${caretWidth()}px`;
    input.style.height = `${caret?.height ?? node.fontSize}px`;
  }

  function decoration(): UiLayer | undefined {
    if (!paragraph) return;
    const accent = themeColor("accent");
    const rectangles: UiRect[] = [];
    function rect(id: string, area: Rect, opacity = 1): void {
      rectangles.push({
        type: "rect",
        id,
        ...area,
        transform,
        fill: { type: "solid", color: { ...accent, a: accent.a * opacity } },
      });
    }
    const value = selection();
    if (value.anchor.offset !== value.focus.offset) {
      for (const [i, area] of paragraphSelectionRects(
        paragraph,
        value,
      ).entries())
        rect(`text-selection-${i}`, area, 0.35);
    }
    const range = adapter.composition?.range;
    if (range) {
      const height =
        1.5 / Math.max(0.001, Math.hypot(transform.c, transform.d));
      for (const [i, area] of paragraphSelectionRects(
        paragraph,
        range,
      ).entries()) {
        rect(`text-preedit-${i}`, {
          ...area,
          y: area.y + area.height - height,
          height,
        });
      }
    }
    if (value.anchor.offset === value.focus.offset)
      rect("text-caret", { ...caretRect()!, width: caretWidth() });
    return { rectangles, labels: [], icons: [], clipFrames: display.clips };
  }

  function position(
    current: TextNode,
    camera: Camera,
    clips: readonly FrameNode[],
    nextParagraph = layoutOutlineText(current)?.paragraph,
  ): void {
    display = { node: current, camera, clips };
    paragraph = nextParagraph;
    transform = compose(
      cameraTransform(camera),
      compose(current.transform ?? IDENTITY, translation(current.x, current.y)),
    );
    const family = resolveFontFamily(current.fontFamily);
    const font = fontForFamily(
      family,
      current.fontSize,
      normalizeFontWeight(family, current.fontWeight),
    );
    styleTextBox(
      input,
      font,
      paragraph?.lineHeight ?? getTextLineHeight(current),
      false,
    );
    positionInput();
  }

  function localPoint(point: Point): Point | undefined {
    const inverse = invert(transform);
    if (inverse) return transformPoint(inverse, point);
  }

  function hit(point: Point): boolean {
    if (!paragraph) return false;
    const at = localPoint(point);
    const { node, camera, clips } = display;
    const inset = Math.max(paragraph.capHeight, paragraph.lineHeight) / 2;
    return (
      !!at &&
      at.x >= -inset &&
      at.x <= Math.max(node.width, paragraph.maxAdvance) + inset &&
      at.y >= -inset &&
      at.y <= Math.max(node.height, paragraph.height) + inset &&
      clips.every((frame) => hitTestNode(frame, screenToWorld(camera, point)))
    );
  }

  function setSelection(value: TextSelection) {
    if (!model.setSelection(value)) return;
    adapter.sync();
    positionInput();
    invalidate?.();
  }

  function select(event: PointerEvent, point: Point): boolean {
    if (!paragraph || !hit(point)) return false;
    if (adapter.composing) {
      event.preventDefault();
      return true;
    }
    const { x, y } = localPoint(point)!;
    const at = hitParagraphCaret(paragraph, x, y);
    drag = { id: event.pointerId, extend: event.shiftKey };
    setSelection({
      anchor: event.shiftKey ? model.selection.anchor : at,
      focus: at,
    });
    if (event.pointerType !== "touch") input.focus({ preventScroll: true });
    surface.setPointerCapture(event.pointerId);
    return true;
  }

  function eventPoint(event: MouseEvent): Point | undefined {
    const bounds = surface.getBoundingClientRect();
    return localPoint({
      x: ((event.clientX - bounds.left) * surface.clientWidth) / bounds.width,
      y: ((event.clientY - bounds.top) * surface.clientHeight) / bounds.height,
    });
  }

  const options = { signal: events.signal };
  function releaseDrag() {
    const id = drag?.id;
    drag = undefined;
    if (id !== undefined && surface.hasPointerCapture(id))
      surface.releasePointerCapture(id);
  }
  surface.addEventListener(
    "mousedown",
    (event) => {
      if (!drag || !paragraph || event.button !== 0) return;
      event.preventDefault();
      const at = eventPoint(event);
      if (!at || drag.extend || event.detail < 2) return;
      drag.unit = event.detail === 2 ? "word" : "paragraph";
      drag.initial = hitTextUnit(paragraph, model.text, at.x, at.y, drag.unit);
      setSelection(drag.initial);
    },
    options,
  );
  const moveSelection = (event: PointerEvent) => {
    if (!drag || drag.id !== event.pointerId || !paragraph) return;
    const at = eventPoint(event);
    if (!at) return;
    const { unit, initial } = drag;
    if (!unit || !initial) {
      setSelection({
        anchor: model.selection.anchor,
        focus: hitParagraphCaret(paragraph, at.x, at.y),
      });
    } else {
      const next = hitTextUnit(paragraph, model.text, at.x, at.y, unit);
      setSelection(
        next.anchor.offset < initial.anchor.offset
          ? { anchor: initial.focus, focus: next.anchor }
          : { anchor: initial.anchor, focus: next.focus },
      );
    }
  };
  const capture = { ...options, capture: true };
  window.addEventListener(
    "pointermove",
    (event) => {
      if (drag?.id !== event.pointerId) return;
      if (event.pointerType === "mouse" && !event.buttons) releaseDrag();
      else moveSelection(event);
    },
    capture,
  );
  window.addEventListener(
    "pointerup",
    (event) => {
      if (drag?.id !== event.pointerId) return;
      moveSelection(event);
      releaseDrag();
      if (event.pointerType === "touch") input.focus({ preventScroll: true });
    },
    capture,
  );
  for (const type of ["pointercancel", "lostpointercapture"] as const)
    surface.addEventListener(
      type,
      (event) => {
        if (drag?.id === event.pointerId) releaseDrag();
      },
      options,
    );
  input.addEventListener(
    "blur",
    () => {
      preview(model.text);
      finish(true);
    },
    options,
  );
  input.addEventListener(
    "keydown",
    (event) => {
      if (adapter.composing || event.isComposing || event.keyCode === 229)
        return;
      if (
        event.key !== "Escape" &&
        !(event.key === "Enter" && (event.metaKey || event.ctrlKey))
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      finish(event.key !== "Escape");
      surface.focus({ preventScroll: true });
    },
    options,
  );
  surface.append(input);
  position(node, camera, clipFrames, initialParagraph);
  input.focus({ preventScroll: true });
  return {
    position,
    hit,
    select,
    get decoration() {
      return decoration();
    },
    close() {
      events.abort();
      releaseDrag();
      input.remove();
    },
  };
}
