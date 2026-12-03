import { resolveSelectSize } from './select-layout.ts';
import type { ControlLabelStyle } from './typography.ts';
import type { Rect } from '../core/geometry.ts';

export const ACCORDION_PANEL_INSET = 2;
export const ACCORDION_PANEL_RADIUS = 10;
export const ACCORDION_CONTENT_RADIUS = ACCORDION_PANEL_RADIUS - ACCORDION_PANEL_INSET;

/** Header and content share the same small inset inside their panel surface. */
export function insetAccordionPanel(panel: Rect): Rect {
  const x = Math.min(ACCORDION_PANEL_INSET, panel.width / 2);
  const y = Math.min(ACCORDION_PANEL_INSET, panel.height / 2);
  return { x: panel.x + x, y: panel.y + y, width: Math.max(0, panel.width - 2 * x), height: Math.max(0, panel.height - 2 * y) };
}

export function accordionHeaderHeight(labelStyle?: ControlLabelStyle): number {
  return resolveSelectSize(labelStyle).height;
}
