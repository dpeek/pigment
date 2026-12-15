import type { Rect } from "../core/geometry.ts";
import { CHECKBOX_HEIGHT } from "../checkbox-component.ts";
import { iconCatalog } from "../icons/index.ts";
import { themeColor } from "../theme.ts";
import type { UiLayer, UiRect } from "../ui.ts";
import { focusOutline } from "./focus-ring.ts";
import type { InteractionFills } from "./interaction-fill.ts";
import { layoutLabel, measureText, type ShapeLabel } from "./text.ts";
import { fontForRole } from "./typography.ts";

type CheckboxProps = {
  id: string;
  bounds: Rect;
  label?: string;
  labelPosition?: "left" | "right";
  flush?: boolean;
  motion?: InteractionFills;
  shapeLabel?: ShapeLabel;
};

export type CheckboxState = {
  checked: boolean | "mixed";
  hovered?: boolean;
  pressed?: boolean;
  focused?: boolean;
  disabled?: boolean;
};

export function createCheckboxInput(
  id: string,
  label: string | HTMLLabelElement,
  onChange: (checked: boolean) => void,
  signal: AbortSignal,
): HTMLInputElement {
  const input = document.createElement("input");
  input.id = id;
  input.type = "checkbox";
  input.className = "visually-hidden";
  if (typeof label === "string") input.setAttribute("aria-label", label);
  else label.append(input);
  input.addEventListener(
    "change",
    () => {
      if (!input.disabled) onChange(input.checked);
    },
    { signal },
  );
  return input;
}

/** The indicator and label share a hit area. A flush checkbox draws from its top edge. */
export function renderCheckbox(
  {
    id,
    bounds,
    label,
    labelPosition = "right",
    flush = false,
    motion,
    shapeLabel,
  }: CheckboxProps,
  state: CheckboxState,
): UiLayer {
  const size = Math.min(CHECKBOX_HEIGHT, bounds.width, bounds.height);
  if (size <= 0) return { rectangles: [], icons: [], labels: [] };
  const inset = flush ? 0 : Math.min(4, (bounds.width - size) / 2);
  let x = flush ? bounds.x : bounds.x + (bounds.width - size) / 2;
  if (label)
    x =
      labelPosition === "left"
        ? bounds.x + bounds.width - inset - size
        : bounds.x + inset;
  const box = {
    x,
    y: flush ? bounds.y : bounds.y + (bounds.height - size) / 2,
    width: size,
    height: size,
  };
  const { checked, disabled } = state;
  const tone = checked
    ? "accent"
    : disabled
      ? "surface"
      : state.pressed
        ? "pressed"
        : state.hovered
          ? "hover"
          : "surface";
  const fill = themeColor(tone === "surface" ? "field-background" : tone);
  const target = disabled ? { ...fill, a: fill.a * 0.4 } : fill;
  const text = themeColor("text");
  const foreground = disabled ? { ...text, a: text.a * 0.4 } : text;
  const strokeAlpha = disabled
    ? 0.2
    : state.pressed || state.hovered
      ? 0.8
      : 0.45;
  const radius = Math.min(4, size / 2);
  const rectangles: UiRect[] = [
    {
      type: "rect",
      id,
      ...box,
      cornerRadius: radius,
      fill: {
        type: "solid",
        color: motion?.fill(id, disabled ? "disabled" : tone, target) ?? target,
      },
      stroke: {
        width: 1,
        paint: { type: "solid", color: { ...text, a: text.a * strokeAlpha } },
      },
    },
  ];
  if (state.focused && !disabled)
    rectangles.push(focusOutline(`${id}-focus`, box, radius));
  const icons = checked
    ? [
        {
          source: iconCatalog[checked === "mixed" ? "minus" : "check"],
          ...box,
          color: foreground,
        },
      ]
    : [];
  if (!label) return { rectangles, icons, labels: [] };

  const gap = 8;
  const font = fontForRole("label", 12);
  const fitted = layoutLabel(
    {
      text: label,
      font,
      x: box.x + size + gap,
      y: box.y + size / 2,
      color: foreground,
    },
    shapeLabel,
    bounds.width - 2 * inset - size - gap,
  );
  if (fitted.text && labelPosition === "left")
    fitted.x =
      box.x -
      gap -
      (fitted.glyphRun?.advance ?? measureText(fitted.text, font));
  return { rectangles, icons, labels: fitted.text ? [fitted] : [] };
}
