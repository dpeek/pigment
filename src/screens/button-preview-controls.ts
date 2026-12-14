import {
  compose,
  intersectRects,
  rotation,
  translation,
} from "../core/geometry.ts";
import type { Rect } from "../core/geometry.ts";
import type { Motion } from "../core/motion.ts";
import { iconCatalog } from "../icons/index.ts";
import { themeColor } from "../theme.ts";
import type { TextLabel, UiIcon, UiLayer, UiRect } from "../ui.ts";
import { createInteractionFills } from "../ui/interaction-fill.ts";
import { focusRing } from "../ui/focus-ring.ts";
import {
  createPreviewSelects,
  positionPreviewElement,
} from "./preview-selects.ts";
import { fitLabel } from "../ui/text.ts";
import { inspectorLabelStyle } from "../ui/typography.ts";
import {
  BUTTON_DIMENSIONS,
  DIMENSION_LABELS,
  DIMENSION_VALUES,
  VALUE_LABELS,
  fixedDimension,
} from "./button-preview-layout.ts";
import type {
  ButtonComparison,
  ButtonDimension,
  ButtonValue,
} from "./button-preview-layout.ts";

type Axis = "columns" | "rows";
type ControlLayout = Record<Axis | "fixed", { label: Rect; field: Rect }>;
const axisLabels = { columns: "Columns", rows: "Rows" } as const;
const axes = ["columns", "rows"] as const;
const dimensionOptions = BUTTON_DIMENSIONS.map((value) => ({
  value,
  label: DIMENSION_LABELS[value],
}));
const hitStyle =
  "position:absolute;box-sizing:border-box;opacity:0;pointer-events:auto;cursor:pointer;padding:0;border:0;margin:0;font:inherit";

function stepperArrow(field: Rect, direction: number): Rect {
  const width = Math.min(32, field.width / 3);
  return {
    ...field,
    x: direction < 0 ? field.x : field.x + field.width - width,
    width,
  };
}

function chevron(cx: number, cy: number, size: number, angle = 0): UiIcon {
  return {
    source: iconCatalog["chevron-down"],
    x: cx - size / 2,
    y: cy - size / 2,
    width: size,
    height: size,
    color: themeColor("text"),
    transform: angle
      ? compose(
          translation(cx, cy),
          compose(rotation(angle), translation(-cx, -cy)),
        )
      : undefined,
  };
}

/** Axis fields and menus use the same GPU select and semantic combobox as the inspector. */
export function createButtonPreviewControls(
  surface: HTMLElement,
  onAxis: (axis: Axis, dimension: ButtonDimension) => void,
  onFixedValue: (value: ButtonValue) => void,
  onReveal?: (bounds: Rect) => void,
  motion?: Motion,
) {
  const events = new AbortController();
  const fills = createInteractionFills(motion);
  const group = document.createElement("div");
  group.hidden = true;
  group.setAttribute("data-button-controls", "");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Button comparison");
  group.setAttribute("aria-controls", "button-matrix-scroll");
  group.style.cssText =
    "position:absolute;overflow:clip;pointer-events:none;z-index:1";
  const stepper = document.createElement("div");
  stepper.setAttribute("role", "group");
  const output = document.createElement("span");
  output.className = "visually-hidden";
  output.setAttribute("role", "status");
  const steps = [-1, 1].map((direction) => {
    const button = document.createElement("button");
    button.type = "button";
    button.id = direction < 0 ? "button-fixed-previous" : "button-fixed-next";
    button.style.cssText = hitStyle;
    button.addEventListener(
      "click",
      () => {
        if (!current || button.disabled) return;
        const dimension = fixedDimension(current.comparison);
        const values: readonly ButtonValue[] = DIMENSION_VALUES[dimension];
        const index = values.indexOf(current.comparison.fixed[dimension]);
        onFixedValue(
          values[(index + direction + values.length) % values.length],
        );
      },
      { signal: events.signal },
    );
    button.addEventListener("focus", () => reveal("fixed"), {
      signal: events.signal,
    });
    stepper.append(button);
    return { button, direction };
  });
  let current:
    | { controls: ControlLayout; viewport: Rect; comparison: ButtonComparison }
    | undefined;
  function reveal(id: keyof ControlLayout): void {
    if (!current) return;
    const field = current.controls[id].field;
    if (
      field.y < current.viewport.y ||
      field.y + field.height > current.viewport.y + current.viewport.height
    )
      onReveal?.(field);
  }
  const fields = createPreviewSelects(
    surface,
    group,
    axes.map((axis) => ({
      id: `button-axis-${axis}`,
      label: axisLabels[axis],
      options: dimensionOptions,
      labelStyle: inspectorLabelStyle,
      onChange: (value: ButtonDimension) => onAxis(axis, value),
    })),
    onReveal,
    motion,
  );
  stepper.append(output);
  group.append(stepper);
  surface.append(group);
  group.addEventListener("keydown", (event) => event.stopPropagation(), {
    signal: events.signal,
  });
  group.addEventListener("pointerdown", (event) => event.stopPropagation(), {
    signal: events.signal,
  });

  return {
    update(
      controls: ControlLayout,
      viewport: Rect,
      comparison: ButtonComparison,
      active: boolean,
    ): void {
      const visible = active && viewport.width > 0 && viewport.height > 0;
      // A cached layout may be redrawn for hover and focus without touching native controls.
      if (
        visible &&
        current?.controls === controls &&
        current.comparison === comparison &&
        current.viewport.x === viewport.x &&
        current.viewport.y === viewport.y &&
        current.viewport.width === viewport.width &&
        current.viewport.height === viewport.height
      )
        return;
      current = visible ? { controls, viewport, comparison } : undefined;
      group.hidden = group.inert = !visible;
      if (visible) positionPreviewElement(group, viewport);
      fields.update(
        viewport,
        viewport,
        axes.map((axis) => ({
          bounds: controls[axis].field,
          value: comparison[axis],
        })),
        visible,
      );
      const dimension = fixedDimension(comparison);
      const name = DIMENSION_LABELS[dimension].toLowerCase();
      stepper.setAttribute("aria-label", `Fixed ${name}`);
      const caption = `${DIMENSION_LABELS[dimension]}: ${VALUE_LABELS[comparison.fixed[dimension]]}`;
      if (output.textContent !== caption) output.textContent = caption;
      for (const { button, direction } of steps) {
        const bounds = stepperArrow(controls.fixed.field, direction);
        button.disabled = !visible || bounds.width <= 0;
        if (!visible || !intersectRects(bounds, viewport))
          fills.clear(button.id);
        button.setAttribute(
          "aria-label",
          `${direction < 0 ? "Previous" : "Next"} ${name}`,
        );
        if (visible) positionPreviewElement(button, bounds, viewport);
      }
    },
    get hasFocus(): boolean {
      return (
        fields.hasFocus ||
        steps.some(({ button }) => button === document.activeElement)
      );
    },
    get layers(): UiLayer[] {
      if (!current) return [];
      const rectangles: UiRect[] = [],
        labels: TextLabel[] = [],
        icons: UiIcon[] = [];
      const { controls, viewport, comparison } = current;
      const font = inspectorLabelStyle.font;
      const dimension = fixedDimension(comparison);
      for (const id of ["columns", "rows", "fixed"] as const) {
        const { label, field } = controls[id];
        const centerY = field.y + field.height / 2;
        const legend =
          id === "fixed"
            ? `Fixed ${DIMENSION_LABELS[dimension].toLowerCase()}`
            : axisLabels[id];
        labels.push({
          text: fitLabel(legend, label.width, font),
          font,
          x: label.x,
          y: label.y + label.height / 2,
          color: themeColor("text-muted"),
        });
        if (id === "fixed") {
          rectangles.push({
            type: "rect",
            id: "button-fixed-field",
            ...field,
            cornerRadius: 4,
            fill: { type: "solid", color: themeColor("field-background") },
          });
          for (const { button, direction } of steps) {
            const bounds = stepperArrow(field, direction);
            if (!intersectRects(bounds, viewport)) continue;
            const tone = button.matches(":active")
              ? "pressed"
              : button.matches(":hover")
                ? "hover"
                : "surface";
            const color = fills.fill(
              button.id,
              tone,
              themeColor(tone === "surface" ? "field-background" : tone),
            );
            rectangles.push({
              type: "rect",
              id: button.id,
              ...bounds,
              cornerRadius: 4,
              fill: { type: "solid", color },
              stroke: button.matches(":focus-visible")
                ? focusRing()
                : undefined,
            });
            icons.push(
              chevron(
                bounds.x + bounds.width / 2,
                centerY,
                Math.min(16, bounds.width),
                (-direction * Math.PI) / 2,
              ),
            );
          }
          const available = field.width - 2 * stepperArrow(field, 1).width;
          labels.push({
            text: fitLabel(
              VALUE_LABELS[comparison.fixed[dimension]],
              available,
              font,
            ),
            font,
            x: field.x + field.width / 2,
            y: centerY,
            align: "center",
            color: themeColor("text"),
          });
        }
      }
      return [{ rectangles, labels, icons, clip: viewport }, ...fields.layers];
    },
    destroy(): void {
      events.abort();
      fills.clear();
      fields.destroy();
      group.remove();
    },
  };
}
