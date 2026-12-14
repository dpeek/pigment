import type { Rect } from "../core/geometry.ts";
import {
  controlIconSize,
  paddedControlHeight,
  resolveControlGap,
  resolveControlPadding,
} from "./metrics.ts";
import { resolveTextStyle, type ControlLabelStyle } from "./typography.ts";

/** Shared dimensions for list rows, options, and their leading/trailing icons. */
export function resolveListRowSize(
  { font, fontSize }: ControlLabelStyle = resolveTextStyle("label"),
) {
  const { paddingX, paddingY } = resolveControlPadding(fontSize);
  const iconSize = controlIconSize(fontSize);
  return {
    font,
    iconSize,
    paddingX,
    paddingY,
    gap: resolveControlGap(fontSize),
    height: paddedControlHeight(iconSize, paddingY),
  };
}

export function layoutListRowContent(
  bounds: Rect,
  options: { leading?: boolean; trailing?: boolean; indent?: number } = {},
  style = resolveListRowSize(),
) {
  const indent = Math.min(
    Math.max(0, options.indent ?? 0),
    Math.max(0, bounds.width),
  );
  const width = Math.max(0, bounds.width - indent);
  const iconCount = Number(!!options.leading) + Number(!!options.trailing);
  const iconSize = Math.max(
    0,
    Math.min(style.iconSize, bounds.height, width / Math.max(1, iconCount)),
  );
  const freeWidth = Math.max(0, width - iconCount * iconSize);
  const inset = Math.min(style.paddingX, freeWidth / 2);
  const gap = iconCount
    ? Math.min(style.gap, (freeWidth - inset * 2) / iconCount)
    : 0;
  const iconY = bounds.y + (bounds.height - iconSize) / 2;
  const leading = {
    x: bounds.x + indent + inset,
    y: iconY,
    width: iconSize,
    height: iconSize,
  };
  const trailing = {
    ...leading,
    x: bounds.x + bounds.width - inset - iconSize,
  };
  const labelX = leading.x + (options.leading ? iconSize + gap : 0);
  const labelWidth = Math.max(
    0,
    width - inset * 2 - iconCount * (iconSize + gap),
  );
  return { inset, leading, trailing, labelX, labelWidth };
}
