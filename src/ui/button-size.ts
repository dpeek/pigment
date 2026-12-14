import {
  controlIconSize,
  paddedControlHeight,
  resolveControlGap,
  resolveControlPadding,
} from "./metrics.ts";
import { inspectorLabelStyle, resolveTextStyle } from "./typography.ts";
import type { ControlLabelStyle } from "./typography.ts";

export const BUTTON_SIZES = ["small", "medium", "large"] as const;
export type ButtonSize = (typeof BUTTON_SIZES)[number];

const sizeSteps = { small: -1, medium: 0, large: 1 } as const;

/** Icon artwork, padding and the icon-to-label gap follow the button's label size. */
export function resolveButtonSize(
  size: ButtonSize,
  labelOverride?: ControlLabelStyle,
) {
  const step = sizeSteps[size];
  const label = labelOverride ?? resolveTextStyle("label", step);
  return {
    font: label.font,
    iconSize: controlIconSize(label.fontSize),
    ...resolveControlPadding(label.fontSize),
    gap: resolveControlGap(label.fontSize),
  };
}

/** Natural icon artwork and square button sizes in CSS pixels. */
export function resolveIconButtonSize(
  labelFontSize = resolveTextStyle("label").fontSize,
) {
  const iconSize = controlIconSize(labelFontSize);
  const { paddingY } = resolveControlPadding(labelFontSize);
  return { iconSize, buttonSize: paddedControlHeight(iconSize, paddingY) };
}

export const inspectorIconSize = controlIconSize(inspectorLabelStyle.fontSize);
