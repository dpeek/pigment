import type { Color } from "../core/color.ts";
import type { Rect } from "../core/geometry.ts";
import { iconCatalog, type IconId } from "../icons/index.ts";
import { measureFontBox } from "../text-metrics.ts";
import type { UiIcon, UiLayer, UiRect } from "../ui";
import { focusRing } from "./focus-ring.ts";
import type { InteractionFills } from "./interaction-fill.ts";
import { themeColor } from "../theme.ts";
import { layoutListRowContent, resolveListRowSize } from "./list-row-layout.ts";
import { uiMetrics } from "./metrics.ts";
import { layoutLabel, type ShapeLabel } from "./text.ts";

export type ListRowState = {
  selected?: boolean;
  hovered?: boolean;
  pressed?: boolean;
  focused?: boolean;
  disabled?: boolean;
};
export type ListRowProps = {
  id: string;
  bounds: Rect;
  label: string;
  icon?: IconId;
  trailingIcon?: IconId;
  trailingIconColor?: Color;
  reserveTrailingIcon?: boolean;
  indent?: number;
  align?: "left" | "center";
  cornerRadius?: number;
  style?: ReturnType<typeof resolveListRowSize>;
  shapeLabel?: ShapeLabel;
  motion?: InteractionFills;
};

/** Shared row visuals and content geometry; owners retain selection and interaction semantics. */
export function renderListRow(
  props: ListRowProps,
  state: ListRowState = {},
): UiLayer {
  const { id, bounds } = props;
  const style = props.style ?? resolveListRowSize();
  const content = layoutListRowContent(
    bounds,
    {
      leading: !!props.icon,
      trailing: !!props.trailingIcon || props.reserveTrailingIcon,
      indent: props.indent,
    },
    style,
  );
  const tone = state.selected
    ? "accent"
    : state.disabled
      ? "disabled"
      : state.pressed
        ? "pressed"
        : state.hovered
          ? "hover"
          : "surface";
  const target = themeColor(tone === "disabled" ? "surface" : tone);
  const color = props.motion?.fill(id, tone, target) ?? target;
  const radius = Math.max(
    0,
    Math.min(
      props.cornerRadius ?? uiMetrics.listItemRadius,
      bounds.width / 2,
      bounds.height / 2,
    ),
  );
  const focused = state.focused && !state.disabled;
  const rectangles: UiRect[] = [
    {
      type: "rect",
      id,
      ...bounds,
      cornerRadius: radius,
      fill: { type: "solid", color },
      stroke: focused ? focusRing() : undefined,
    },
  ];
  if (focused && state.selected && bounds.width > 4 && bounds.height > 4) {
    // Separate the accent ring from the selected fill inside the clipped row.
    rectangles.push({
      type: "rect",
      id: `${id}-focus-gap`,
      x: bounds.x + 2,
      y: bounds.y + 2,
      width: bounds.width - 4,
      height: bounds.height - 4,
      cornerRadius: Math.max(0, radius - 2),
      stroke: {
        width: 1,
        paint: { type: "solid", color: themeColor("surface") },
      },
    });
  }
  const foreground = (color: Color) =>
    state.disabled ? { ...color, a: color.a * 0.4 } : color;
  const textColor = foreground(themeColor("text"));
  const icons: UiIcon[] = [];
  if (props.icon && content.leading.width > 0)
    icons.push({
      source: iconCatalog[props.icon],
      ...content.leading,
      color: textColor,
    });
  if (props.trailingIcon && content.trailing.width > 0)
    icons.push({
      source: iconCatalog[props.trailingIcon],
      ...content.trailing,
      color: foreground(props.trailingIconColor ?? themeColor("text")),
    });
  const label = layoutLabel(
    {
      text: props.label,
      font: style.font,
      x:
        content.labelX +
        (props.align === "center" ? content.labelWidth / 2 : 0),
      y: bounds.y + bounds.height / 2,
      align: props.align ?? "left",
      color: textColor,
    },
    props.shapeLabel,
    content.labelWidth,
  );
  const visible =
    label.text &&
    bounds.height >=
      (label.glyphRun?.capHeight ?? measureFontBox(style.font).capHeight);
  return { rectangles, icons, labels: visible ? [label] : [] };
}
