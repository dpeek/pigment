import type { Rect } from './core/geometry.ts';
import { box, column, findLayout, layout } from './core/layout.ts';
import type { IconId } from './icons/index.ts';

export const APP_DOCK_WIDTH = 48;
export const SCREENS = ['editor', 'icons'] as const;
export type Screen = typeof SCREENS[number];

/** Screen overlays share full-canvas coordinates and reserve the dock on the left. */
export function appContentBounds(width: number, height: number): Rect {
  width = Number.isFinite(width) ? Math.max(0, width) : 0;
  height = Number.isFinite(height) ? Math.max(0, height) : 0;
  const x = Math.min(APP_DOCK_WIDTH, width);
  return { x, y: 0, width: width - x, height };
}

export function layoutScreenNavigation(height: number) {
  const tree = column(SCREENS.map((screen) => box(screen, { width: 32, height: 32 })), {
    padding: 8, gap: 4,
  });
  const bounds = { x: 0, y: 0, width: APP_DOCK_WIDTH, height: Math.max(0, height) };
  const result = layout(tree, bounds);
  return { bounds, iconSize: 20, buttons: SCREENS.map((screen) => ({
    screen, icon: screen satisfies IconId, ...findLayout(result, screen).bounds,
  })) };
}
