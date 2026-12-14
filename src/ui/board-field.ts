import type { Rect } from "../core/geometry.ts";
import { box, column, layout } from "../core/layout.ts";
import {
  FIELD_LABEL_GAP,
  FIELD_LABEL_HEIGHT,
  fieldShowsLabel,
  type FieldComponentProps,
} from "../field-component.ts";
import { themeColor } from "../theme.ts";
import type { UiLayer } from "../ui.ts";
import { boardInputFont } from "./board-text-input.ts";
import { layoutLabel } from "./text.ts";

/** A Field reserves a label row and lays out its one control within the remaining space. */
export function layoutBoardField(
  bounds: Rect,
  props: FieldComponentProps,
): { label?: Rect; control: Rect } {
  if (!fieldShowsLabel(props)) return { control: bounds };
  const { children } = layout(
    column(
      [
        box("label", { width: "fill", height: FIELD_LABEL_HEIGHT }),
        box("control", { width: "fill", height: "fill" }),
      ],
      { gap: FIELD_LABEL_GAP },
    ),
    bounds,
  );
  return { label: children[0].bounds, control: children[1].bounds };
}

export function renderBoardFieldLabel(
  bounds: Rect,
  label: string,
  disabled?: boolean,
): UiLayer {
  const text = layoutLabel(
    {
      text: label,
      font: boardInputFont(),
      color: themeColor(disabled ? "text-muted" : "text"),
      x: bounds.x,
      y: bounds.y + bounds.height / 2,
    },
    undefined,
    bounds.width,
  );
  return { rectangles: [], icons: [], labels: text.text ? [text] : [] };
}
