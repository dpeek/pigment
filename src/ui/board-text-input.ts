import type { Rect } from "../core/geometry.ts";
import type { TextInputComponentProps } from "../text-input-component.ts";
import { themeColor } from "../theme.ts";
import type { RectNode } from "../scene.ts";
import type { UiLayer } from "../ui.ts";
import { focusRing } from "./focus-ring.ts";
import { renderInputValue, type InputDraft } from "./input-value.ts";
import { uiMetrics } from "./metrics.ts";
import { layoutLabel } from "./text.ts";
import { resolveTextStyle } from "./typography.ts";

export const BOARD_INPUT_PADDING = 8;
export const boardInputFont = () => resolveTextStyle("label").font;

export type BoardTextInputAppearance = {
  /** Already masked for password fields. */
  text: string;
  draft?: InputDraft;
};

export function renderBoardTextInput(
  id: string,
  bounds: Rect,
  props: TextInputComponentProps,
  appearance?: BoardTextInputAppearance,
): { surface: RectNode; content: UiLayer } {
  const { text = "", draft } = appearance ?? {};
  const { disabled, placeholder = "" } = props;
  const color = themeColor(disabled ? "text-muted" : "text");
  const font = boardInputFont();
  const surface: RectNode = {
    type: "rect",
    id,
    ...bounds,
    cornerRadius: Math.min(
      uiMetrics.controlRadius,
      bounds.width / 2,
      bounds.height / 2,
    ),
    fill: { type: "solid", color: themeColor("field-background") },
    stroke:
      draft && !disabled
        ? focusRing()
        : { width: 1, paint: { type: "solid", color: themeColor("border") } },
  };
  if (draft && !disabled)
    return {
      surface,
      content: renderInputValue({
        id,
        bounds,
        text,
        placeholder,
        font,
        color,
        draft,
        inset: BOARD_INPUT_PADDING,
      }),
    };
  const label = layoutLabel(
    {
      text: text || placeholder,
      font,
      color: text ? color : themeColor("text-muted"),
      x: bounds.x + BOARD_INPUT_PADDING,
      y: bounds.y + bounds.height / 2,
    },
    undefined,
    bounds.width - 2 * BOARD_INPUT_PADDING,
  );
  return {
    surface,
    content: { rectangles: [], icons: [], labels: label.text ? [label] : [] },
  };
}
