import type { Rect } from "../core/geometry.ts";
import { graphemes } from "../core/text-segments.ts";
import { lineCaretStops } from "../core/text-selection.ts";
import { themeColor } from "../theme.ts";
import { measureFontBox } from "../text-metrics.ts";
import type { TextLabel, UiLayer, UiRect } from "../ui.ts";
import { layoutLabel, measureText, type ShapeLabel } from "./text.ts";

type Range = { start: number; end: number };
export type InputDraft = Range & { scrollLeft: number; composition?: Range };

export function trackInputDraft(input: HTMLInputElement, signal: AbortSignal) {
  let composing: { start: number; tail: number } | undefined;
  function range(): Range {
    return {
      start: input.selectionStart ?? input.value.length,
      end: input.selectionEnd ?? input.value.length,
    };
  }
  input.addEventListener(
    "compositionstart",
    () => {
      const { start, end } = range();
      composing = { start, tail: input.value.length - end };
    },
    { signal },
  );
  for (const type of ["compositionend", "blur"] as const)
    input.addEventListener(
      type,
      () => {
        composing = undefined;
      },
      { signal },
    );
  return {
    get composing() {
      return composing !== undefined;
    },
    read(scale = 1): InputDraft {
      const start = Math.min(composing?.start ?? 0, input.value.length);
      return {
        ...range(),
        scrollLeft: (input.scrollLeft || 0) / scale,
        composition: composing && {
          start,
          end: Math.max(start, input.value.length - composing.tail),
        },
      };
    },
  };
}

type InputValue = Pick<TextLabel, "text" | "font" | "color"> & {
  id: string;
  bounds: Rect;
  shapeLabel?: ShapeLabel;
  draft?: InputDraft;
  placeholder?: string;
  inset?: number;
};

export function renderInputValue({
  id,
  bounds,
  text,
  font,
  color,
  shapeLabel,
  draft,
  placeholder,
  inset = 4,
}: InputValue): UiLayer {
  const label = layoutLabel(
    {
      text: text || placeholder || "",
      font,
      x: bounds.x + inset,
      y: bounds.y + bounds.height / 2,
      color: !text && placeholder ? themeColor("text-muted") : color,
    },
    shapeLabel,
  );
  const rectangles: UiRect[] = [];
  if (draft) {
    const offsets = Array.from(graphemes.segment(text), ({ index }) => index);
    offsets.push(text.length);
    const carets =
      text &&
      label.glyphRun &&
      lineCaretStops(offsets, 0, offsets.length - 1, label.glyphRun);
    const advanceAt = (offset: number) => {
      if (offset <= 0) return 0;
      if (carets)
        return (
          carets.find((stop) => stop.offset >= offset)?.x ?? carets.at(-1)!.x
        );
      return measureText(text.slice(0, offset), font);
    };
    const { start, end, composition } = draft;
    const left = advanceAt(start);
    const selected = end > start;
    const available = Math.max(0, bounds.width - inset * 2 - 1);
    const scrollLeft = selected
      ? draft.scrollLeft
      : Math.min(left, Math.max(draft.scrollLeft, left - available));
    label.x -= scrollLeft;
    const height = Math.min(
      bounds.height,
      measureFontBox(font).lineHeight ?? (label.glyphRun?.capHeight ?? 9) + 4,
    );
    const y = label.y - height / 2;
    const accent = themeColor("accent");
    rectangles.push({
      type: "rect",
      id: `${id}-${selected ? "selection" : "caret"}`,
      x: label.x + left,
      y,
      width: selected ? advanceAt(end) - left : 1,
      height,
      fill: {
        type: "solid",
        color: selected ? { ...accent, a: accent.a * 0.36 } : color,
      },
    });
    if (composition && composition.end > composition.start) {
      const from = advanceAt(composition.start);
      rectangles.push({
        type: "rect",
        id: `${id}-composition`,
        x: label.x + from,
        y: y + height - 1,
        width: advanceAt(composition.end) - from,
        height: 1,
        fill: { type: "solid", color: accent },
      });
    }
  }
  return {
    labels: label.text ? [label] : [],
    rectangles,
    icons: [],
    clip: bounds,
  };
}
