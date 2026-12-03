import type { Rect } from '../core/geometry.ts';
import { layoutSelectContent, resolveSelectSize } from './select-layout.ts';
import type { ControlLabelStyle } from './typography.ts';

export function accordionHeaderHeight(labelStyle?: ControlLabelStyle): number {
  return resolveSelectSize(labelStyle).height;
}

/** Content spans from the trigger label's left edge to the chevron's right edge. */
export function accordionContentBounds(header: Rect, labelStyle?: ControlLabelStyle): Rect {
  const { inset } = layoutSelectContent(header, false, resolveSelectSize(labelStyle));
  return { ...header, x: header.x + inset, width: header.width - 2 * inset };
}
