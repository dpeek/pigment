import { rectFitsClip, type Rect } from "../core/geometry.ts";
import type { Motion } from "../core/motion.ts";
import type { IconId } from "../icons/index.ts";
import { themeColor } from "../theme.ts";
import type { UiLayer, UiRect } from "../ui.ts";
import { measureButton, renderButton, type ButtonColors } from "./button.ts";
import { createInteractionFills } from "./interaction-fill.ts";
import { uiMetrics } from "./metrics.ts";
import { fitLabel } from "./text.ts";
import type { TooltipTarget } from "./tooltip.ts";
import { inspectorLabelStyle } from "./typography.ts";

export type IconToggleOption<T extends string> = {
  value: T;
  id: string;
  label: string;
  icon: IconId | (() => IconId);
};

const colors: ButtonColors = {
  surface: { r: 0, g: 0, b: 0, a: 0 },
  hover: themeColor("hover"),
  pressed: themeColor("pressed"),
  accent: themeColor("accent"),
  text: themeColor("text"),
};

export function createIconToggleGroup<T extends string>(
  parent: HTMLElement,
  config: {
    id: string;
    label: string;
    options: readonly IconToggleOption<T>[];
    cornerRadius?: number;
    onChange(value: T): void;
    onFocus?(bounds: Rect): void;
    motion?: Motion;
  },
) {
  const events = new AbortController();
  const fills = createInteractionFills(config.motion);
  const group = document.createElement("div");
  group.id = config.id;
  group.className = "visually-hidden";
  group.setAttribute("role", "radiogroup");
  group.setAttribute("aria-label", config.label);
  const options = config.options.map((option) => {
    const input = document.createElement("input");
    input.id = option.id;
    input.type = "radio";
    input.name = config.id;
    input.setAttribute("aria-label", option.label);
    input.addEventListener(
      "focus",
      () => {
        if (bounds) config.onFocus?.(bounds);
      },
      { signal: events.signal },
    );
    input.addEventListener(
      "change",
      () => {
        if (input.checked && !input.disabled) config.onChange(option.value);
      },
      { signal: events.signal },
    );
    group.append(input);
    return { ...option, input };
  });
  parent.append(group);
  let bounds: Rect | undefined;
  let clip: Rect | undefined;
  let regions: { choice: T; bounds: Rect }[] = [];

  return {
    inputs: new Map(options.map(({ value, input }) => [value, input])),
    get regions() {
      return regions;
    },
    update(
      row: Rect | undefined,
      viewport: Rect,
      value: T | undefined,
      disabled: boolean,
    ) {
      bounds = row;
      clip = viewport;
      group.hidden = !row || row.width <= 0 || row.height > viewport.height;
      for (const { value: choice, input } of options) {
        input.disabled = group.hidden || disabled;
        input.checked = choice === value;
      }
      regions = [];
      if (
        group.hidden ||
        !row ||
        !rectFitsClip(row, viewport) ||
        !options.length
      ) {
        fills.clear();
        return;
      }
      const inset = Math.min(2, row.width / 4, row.height / 4);
      const width = row.width - 2 * inset;
      const gap = Math.min(2, width / (2 * options.length));
      const icon = options[0].icon;
      const natural = measureButton({
        icon: typeof icon === "function" ? icon() : icon,
        size: "small",
      }).height;
      const size = Math.min(
        natural,
        row.height - 2 * inset,
        (width - (options.length - 1) * gap) / options.length,
      );
      const right = row.x + row.width - inset;
      regions = options.map(({ value: choice }, i) => ({
        choice,
        bounds: {
          x: right - size - (options.length - 1 - i) * (size + gap),
          y: row.y + (row.height - size) / 2,
          width: size,
          height: size,
        },
      }));
    },
    layer(hovered?: string, pressed?: string): UiLayer | undefined {
      if (!bounds || !clip || !regions.length) return;
      const rectangles: UiRect[] = [
        {
          type: "rect",
          id: `${config.id}-background`,
          ...bounds,
          cornerRadius: config.cornerRadius ?? uiMetrics.controlRadius,
          fill: { type: "solid", color: themeColor("field-background") },
        },
      ];
      const icons: UiLayer["icons"][number][] = [];
      const tooltipTargets: TooltipTarget[] = [];
      for (const [i, option] of options.entries()) {
        const { input, id, value, label, icon } = option;
        const anchor = regions[i].bounds;
        const state = {
          hovered: hovered === value,
          pressed:
            (pressed === value && hovered === value) ||
            input.matches(":active"),
          focused: input.matches(":focus-visible"),
          selected: input.checked,
          disabled: input.disabled,
        };
        const button = renderButton(
          {
            id,
            icon: typeof icon === "function" ? icon() : icon,
            size: "small",
            bounds: anchor,
            motion: fills,
          },
          state,
          colors,
        );
        rectangles.push(...button.rectangles);
        icons.push(...button.icons);
        if (!state.disabled)
          tooltipTargets.push({
            id,
            anchor,
            label,
            hovered: state.hovered,
            focused: state.focused,
          });
      }
      const font = inspectorLabelStyle.font;
      const label = fitLabel(
        config.label,
        regions[0].bounds.x - bounds.x - 16,
        font,
      );
      return {
        rectangles,
        icons,
        clip,
        tooltipTargets,
        labels: label
          ? [
              {
                text: label,
                font,
                x: bounds.x + 8,
                y: bounds.y + bounds.height / 2,
                color: themeColor("text-muted"),
              },
            ]
          : [],
      };
    },
    destroy() {
      events.abort();
      fills.clear();
      group.remove();
    },
  };
}
