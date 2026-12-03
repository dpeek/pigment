import { resolveSelectSize } from './select-layout.ts';
import type { ControlLabelStyle } from './typography.ts';
import type { Rect } from '../core/geometry.ts';

export const ACCORDION_PANEL_INSET = 2;
export const ACCORDION_PANEL_RADIUS = 10;
export const ACCORDION_CONTENT_RADIUS = ACCORDION_PANEL_RADIUS - ACCORDION_PANEL_INSET;

export function isCompactAccordionViewport(width: number): boolean {
  return width < 560;
}

/** Use the vertical disclosure progress for width too, keeping the host's outer edge fixed. */
export function layoutAccordionWidth(panel: Rect, viewportWidth: number, expansion: number, closedSize: number,
  anchor: 'left' | 'right' = 'right'): Rect {
  if (!isCompactAccordionViewport(viewportWidth) || expansion === 1) return panel;
  const closedWidth = Math.min(panel.width, panel.height, closedSize);
  const width = closedWidth + (panel.width - closedWidth) * expansion;
  return { ...panel, width, x: anchor === 'left' ? panel.x : panel.x + panel.width - width };
}

/** Header and content share the same small inset inside their panel surface. */
export function insetAccordionPanel(panel: Rect): Rect {
  const x = Math.min(ACCORDION_PANEL_INSET, panel.width / 2);
  const y = Math.min(ACCORDION_PANEL_INSET, panel.height / 2);
  return { x: panel.x + x, y: panel.y + y, width: Math.max(0, panel.width - 2 * x), height: Math.max(0, panel.height - 2 * y) };
}

export function accordionHeaderHeight(labelStyle?: ControlLabelStyle): number {
  return resolveSelectSize(labelStyle).height;
}
