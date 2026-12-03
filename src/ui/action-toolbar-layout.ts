import type { Point, Rect } from '../core/geometry.ts';
import { appContentBounds } from '../app-layout.ts';
import { box, findLayout, layout, measureLayout, row } from '../core/layout.ts';
import { resolveIconButtonSize } from './button-size.ts';
import { uiMetrics } from './metrics.ts';

type RoundedRect = Rect & { cornerRadius: number };
export type ActionToolbarButton<Action extends string> = RoundedRect & { action: Action };
export type ActionToolbarLayout<Action extends string> = {
  panel: RoundedRect;
  buttons: ActionToolbarButton<Action>[];
  iconSize: number;
};
export type ActionToolbarGroup<Action extends string> = { actions: readonly Action[]; gapBefore: number };

function toolbarContent<Action extends string>(
  groups: readonly ActionToolbarGroup<Action>[], buttonSize: number, scale: number, padding: number,
  widths: Partial<Record<Action, number>>,
) {
  return row(groups.map((group) => row(group.actions.map((action) =>
    box(action, { width: (widths[action] ?? buttonSize) * scale, height: buttonSize * scale }),
  ), { gap: uiMetrics.toolbarGap * scale, padding: { left: group.gapBefore * scale } })), { padding });
}

/** Shared floating toolbar geometry, including group spacing and nested corner radii. */
export function layoutActionToolbar<Action extends string>(
  width: number, height: number, groups: readonly ActionToolbarGroup<Action>[], widths: Partial<Record<Action, number>> = {},
): ActionToolbarLayout<Action> {
  return layoutActionToolbarInBounds(appContentBounds(width, height), groups, widths);
}

export function layoutActionToolbarInBounds<Action extends string>(
  content: Rect, groups: readonly ActionToolbarGroup<Action>[],
  widths: Partial<Record<Action, number>> = {},
): ActionToolbarLayout<Action> {
  const compact = content.width <= 420;
  const margin = Math.min(content.width / 2, compact ? 8 : 16);
  const { buttonSize, iconSize } = resolveIconButtonSize();
  const natural = measureLayout(toolbarContent(groups, buttonSize, 1, 0, widths));
  const heightScale = Math.min(1, content.height / (buttonSize + 2 * uiMetrics.toolbarPadding));
  const panelWidth = Math.min((natural.width + uiMetrics.toolbarPadding * 2) * heightScale, Math.max(0, content.width - margin * 2));
  const padding = Math.min(uiMetrics.toolbarPadding * heightScale, panelWidth / 2);
  const available = Math.max(0, panelWidth - padding * 2);
  const scale = natural.width > 0 ? Math.min(heightScale, available / natural.width) : 0;
  const tree = toolbarContent(groups, buttonSize, scale, padding, widths);
  const panelHeight = measureLayout(tree).height;
  const panel = {
    x: content.x + (content.width - panelWidth) / 2, y: content.y + Math.max(0, content.height - margin - panelHeight),
    width: panelWidth, height: panelHeight,
    cornerRadius: Math.min(uiMetrics.toolbarRadius, panelWidth / 2, buttonSize * scale / 2 + padding),
  };
  const buttonRadius = Math.max(0, panel.cornerRadius - padding);
  const resolved = layout(tree, panel);
  const buttons = groups.flatMap((group) => group.actions).map((action) => {
    const bounds = findLayout(resolved, action).bounds;
    return { action, ...bounds, cornerRadius: Math.min(buttonRadius, bounds.width / 2, bounds.height / 2) };
  });
  return { panel, buttons, iconSize: iconSize * scale };
}

export function containsPoint(rect: Rect, point: Point): boolean {
  return point.x >= rect.x && point.x < rect.x + rect.width
    && point.y >= rect.y && point.y < rect.y + rect.height;
}

export function pickActionToolbarButton<Action extends string>(
  current: ActionToolbarLayout<Action>, point: Point,
): ActionToolbarButton<Action> | undefined {
  return current.buttons.find((button) => containsPoint(button, point));
}
