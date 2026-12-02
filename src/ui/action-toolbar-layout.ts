import type { Point, Rect } from '../core/geometry.ts';
import { appContentBounds } from '../app-layout.ts';
import { box, findLayout, layout, measureLayout, row } from '../core/layout.ts';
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
  groups: readonly ActionToolbarGroup<Action>[], scale: number, padding: number,
  widths: Partial<Record<Action, number>>,
) {
  return row(groups.map((group) => row(group.actions.map((action) =>
    box(action, { width: (widths[action] ?? uiMetrics.controlHeight) * scale, height: uiMetrics.controlHeight * scale }),
  ), { gap: uiMetrics.toolbarGap * scale, padding: { left: group.gapBefore * scale } })), { padding });
}

/** Shared floating toolbar geometry, including group spacing and nested corner radii. */
export function layoutActionToolbar<Action extends string>(
  viewportWidth: number, viewportHeight: number, groups: readonly ActionToolbarGroup<Action>[],
  widths: Partial<Record<Action, number>> = {},
): ActionToolbarLayout<Action> {
  const content = appContentBounds(viewportWidth, viewportHeight);
  const compact = content.width <= 420;
  const margin = Math.min(content.width / 2, compact ? 8 : 16);
  const natural = measureLayout(toolbarContent(groups, 1, 0, widths));
  const panelWidth = Math.min(natural.width + uiMetrics.toolbarPadding * 2, Math.max(0, content.width - margin * 2));
  const padding = Math.min(uiMetrics.toolbarPadding, panelWidth / 2);
  const available = Math.max(0, panelWidth - padding * 2);
  const scale = natural.width > 0 ? Math.min(1, available / natural.width) : 0;
  const buttonSize = uiMetrics.controlHeight * scale;
  const tree = toolbarContent(groups, scale, padding, widths);
  const panelHeight = measureLayout(tree).height;
  const panel = {
    x: content.x + (content.width - panelWidth) / 2, y: Math.max(0, content.height - margin - panelHeight),
    width: panelWidth, height: panelHeight,
    cornerRadius: Math.min(uiMetrics.toolbarRadius, panelWidth / 2, buttonSize / 2 + padding),
  };
  const buttonRadius = Math.max(0, panel.cornerRadius - padding);
  const resolved = layout(tree, panel);
  const buttons = groups.flatMap((group) => group.actions).map((action) => ({
    action, ...findLayout(resolved, action).bounds, cornerRadius: buttonRadius,
  }));
  return { panel, buttons, iconSize: uiMetrics.iconSize * scale };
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
