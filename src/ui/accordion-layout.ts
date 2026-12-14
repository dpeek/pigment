import { resolveSelectSize } from "./select-layout.ts";
import type { ControlLabelStyle } from "./typography.ts";
import type { Rect } from "../core/geometry.ts";

export const ACCORDION_PANEL_INSET = 2;
export const ACCORDION_PANEL_RADIUS = 10;
export const ACCORDION_CONTENT_RADIUS =
  ACCORDION_PANEL_RADIUS - ACCORDION_PANEL_INSET;

export function isCompactAccordionViewport(width: number): boolean {
  return width < 560;
}

/** Place the popover beside its trigger and keep it inside the available canvas area. */
export function layoutAccordionPopover(
  trigger: Rect,
  viewport: Rect,
  desiredHeight: number,
  desiredWidth = 276,
  side: "left" | "right" = "left",
): Rect {
  const right = viewport.x + viewport.width;
  const leftEnd = Math.max(viewport.x, Math.min(right, trigger.x - 8));
  const rightStart = Math.max(
    viewport.x,
    Math.min(right, trigger.x + trigger.width + 8),
  );
  const leftRoom = leftEnd - viewport.x,
    rightRoom = right - rightStart;
  const width = Math.max(
    0,
    Math.min(desiredWidth, Math.max(leftRoom, rightRoom)),
  );
  const height = Math.max(0, Math.min(viewport.height, desiredHeight));
  const openLeft = side === "left" ? leftRoom >= width : rightRoom < width;
  return {
    x: openLeft ? leftEnd - width : rightStart,
    y: Math.max(
      viewport.y,
      Math.min(trigger.y, viewport.y + viewport.height - height),
    ),
    width,
    height,
  };
}

/** Header and content share the same small inset inside their panel surface. */
export function insetAccordionPanel(panel: Rect): Rect {
  const x = Math.min(ACCORDION_PANEL_INSET, panel.width / 2);
  const y = Math.min(ACCORDION_PANEL_INSET, panel.height / 2);
  return {
    x: panel.x + x,
    y: panel.y + y,
    width: Math.max(0, panel.width - 2 * x),
    height: Math.max(0, panel.height - 2 * y),
  };
}

export function accordionHeaderHeight(labelStyle?: ControlLabelStyle): number {
  return resolveSelectSize(labelStyle).height;
}
