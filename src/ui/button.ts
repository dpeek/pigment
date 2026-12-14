import type { Point, Rect } from "../core/geometry.ts";
import type { Color } from "../core/color.ts";
import { iconCatalog } from "../icons/index.ts";
import type { IconId } from "../icons/index.ts";
import { measureFontBox } from "../text-metrics.ts";
import { themeColor } from "../theme.ts";
import type { UiOverlay } from "../ui.ts";
import { resolveButtonSize } from "./button-size.ts";
import type { ButtonSize } from "./button-size.ts";
import type { InteractionFills } from "./interaction-fill.ts";
import {
  minimumControlSize,
  paddedControlHeight,
  uiMetrics,
} from "./metrics.ts";
import { fitLabel, measureText } from "./text.ts";
import type { ControlLabelStyle } from "./typography.ts";

export { createInteractionFills as createButtonMotion } from "./interaction-fill.ts";

export type ButtonState = {
  hovered?: boolean;
  pressed?: boolean;
  /** The host wants a visible focus indicator, including a pinned preview. */
  focused?: boolean;
  selected?: boolean;
  disabled?: boolean;
};

export type ButtonContent = {
  icon?: IconId;
  text?: string;
  size?: ButtonSize;
  iconSize?: number;
  /** A fixed label style for chrome with an independent type hierarchy. */
  labelStyle?: ControlLabelStyle;
};

/** Natural size in CSS pixels. A single line spans its cap edge to alphabetic baseline. */
export function measureButton({
  icon,
  text,
  size = "medium",
  iconSize: iconSizeOverride,
  labelStyle,
}: ButtonContent) {
  const style = resolveButtonSize(size, labelStyle);
  const font = style.font;
  const iconSize = icon ? Math.max(0, iconSizeOverride ?? style.iconSize) : 0;
  const gap = iconSize > 0 && text ? style.gap : 0;
  const textWidth = text ? measureText(text, font) : 0;
  const capHeight = text ? measureFontBox(font).capHeight : 0;
  const height = paddedControlHeight(
    Math.max(iconSize, capHeight),
    style.paddingY,
  );
  const width = text
    ? Math.max(
        minimumControlSize,
        Math.ceil(iconSize + gap + textWidth + 2 * style.paddingX),
      )
    : height;
  return { width, height, textWidth, font, capHeight, iconSize, gap };
}

export type ButtonProps = ButtonContent & {
  id: string;
  bounds: Rect;
  /** Live hosts own presentation state for their stable button IDs. */
  motion?: InteractionFills;
  /** Reuse the measurement that determined these bounds. */
  measurement?: ReturnType<typeof measureButton>;
  cornerRadius?: number;
  /** Override the default icon scale in a constrained host. */
  contentScale?: number;
};

export type ButtonColors = Record<
  "surface" | "hover" | "pressed" | "accent" | "text",
  Color
>;

const buttonColors: ButtonColors = {
  surface: themeColor("surface"),
  hover: themeColor("hover"),
  pressed: themeColor("pressed"),
  accent: themeColor("accent"),
  text: themeColor("text"),
};

/** Callers own events and lay out the button using its measured bounds. */
export function renderButton(
  props: ButtonProps,
  state: ButtonState = {},
  colors: ButtonColors = buttonColors,
): UiOverlay {
  const { id, bounds } = props;
  const width = Math.max(0, bounds.width),
    height = Math.max(0, bounds.height);
  const measured = props.measurement ?? measureButton(props);
  const availableHeight = props.text ? height : Math.min(width, height);
  const iconScale =
    props.iconSize !== undefined
      ? 1
      : Math.max(
          0,
          Math.min(1, props.contentScale ?? availableHeight / measured.height),
        );
  const iconSize = Math.min(width, height, measured.iconSize * iconScale);
  // A constrained host can give up its padding before truncating a label.
  const available = width - iconSize - measured.gap;
  let label = props.text ?? "";
  let textWidth = measured.textWidth;
  if (height < measured.capHeight || height <= 0) label = "";
  else if (label && textWidth > available) {
    label = fitLabel(label, available, measured.font);
    textWidth = label ? measureText(label, measured.font) : 0;
  }
  const labelWidth = label ? measured.gap + textWidth : 0;
  const left = bounds.x + (width - iconSize - labelWidth) / 2;
  const foreground = state.disabled
    ? { ...colors.text, a: colors.text.a * 0.4 }
    : colors.text;
  const tone = state.selected
    ? "accent"
    : state.disabled
      ? "disabled"
      : state.pressed
        ? "pressed"
        : state.hovered
          ? "hover"
          : "surface";
  const target = colors[tone === "disabled" ? "surface" : tone];
  const background = props.motion?.fill(id, tone, target) ?? target;
  return {
    rectangles: [
      {
        type: "rect",
        id,
        ...bounds,
        cornerRadius: props.cornerRadius ?? uiMetrics.controlRadius,
        fill: { type: "solid", color: background },
        shadow: state.focused && !state.disabled ? "focus" : undefined,
      },
    ],
    icons:
      props.icon && iconSize > 0
        ? [
            {
              source: iconCatalog[props.icon],
              x: left,
              y: bounds.y + (height - iconSize) / 2,
              width: iconSize,
              height: iconSize,
              color: foreground,
            },
          ]
        : [],
    labels: label
      ? [
          {
            text: label,
            font: measured.font,
            x: left + iconSize + measured.gap + textWidth / 2,
            y: bounds.y + height / 2,
            align: "center",
            color: foreground,
          },
        ]
      : [],
  };
}

type ButtonLabel =
  | { label: string; icon?: IconId; accessibleLabel?: string }
  | { label?: undefined; icon: IconId; accessibleLabel: string };

type ButtonLayout = Omit<ButtonProps, "text" | "icon" | "id"> &
  ButtonLabel & {
    id?: string;
    /** Native target in the same coordinate space as the painted bounds. */
    hitBounds?: Rect;
    selected?: boolean;
    disabled?: boolean;
  };

/** A native button supplies interaction and semantics for a Pigment control. */
export function createButton(
  onActivate: (event: MouseEvent) => void,
  element = document.createElement("button"),
) {
  const events = new AbortController();
  element.type = "button";
  element.classList.add("gpu-button");
  element.hidden = true;
  element.disabled = true;
  let props: ButtonProps | undefined;
  let position: Rect | undefined;
  let selected: boolean | undefined;
  element.addEventListener(
    "click",
    (event) => {
      if (!element.disabled && !element.hidden) onActivate(event);
    },
    { signal: events.signal },
  );
  element.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Enter" && event.repeat) event.preventDefault();
    },
    { signal: events.signal },
  );

  return {
    element,
    update(next: ButtonLayout, origin?: Point) {
      const name =
        next.label === undefined
          ? next.accessibleLabel
          : (next.accessibleLabel ?? next.label);
      const {
        label,
        id = element.id,
        disabled = false,
        hitBounds = next.bounds,
        selected: nextSelected,
        ...layout
      } = next;
      if (element.getAttribute("aria-label") !== name)
        element.setAttribute("aria-label", name);
      if (nextSelected !== selected) {
        selected = nextSelected;
        if (selected === undefined) element.removeAttribute("aria-pressed");
        else element.setAttribute("aria-pressed", String(selected));
      }
      const { x, y, width, height } = hitBounds;
      const left = x - (origin?.x ?? 0),
        top = y - (origin?.y ?? 0);
      if (
        !position ||
        position.x !== left ||
        position.y !== top ||
        position.width !== width ||
        position.height !== height
      ) {
        Object.assign(element.style, {
          left: `${left}px`,
          top: `${top}px`,
          width: `${width}px`,
          height: `${height}px`,
        });
        position = { x: left, y: top, width, height };
      }
      element.hidden =
        width <= 0 ||
        height <= 0 ||
        layout.bounds.width <= 0 ||
        layout.bounds.height <= 0;
      element.disabled = disabled || element.hidden;
      props = { ...layout, id, text: label };
    },
    render(paint = renderButton): UiOverlay {
      if (!props || element.hidden)
        return { rectangles: [], icons: [], labels: [] };
      return paint(props, {
        disabled: element.disabled,
        selected,
        hovered: element.matches(":hover"),
        pressed: element.matches(":active"),
        focused: element.matches(":focus-visible"),
      });
    },
    destroy() {
      events.abort();
      element.hidden = true;
      element.disabled = true;
    },
  };
}
