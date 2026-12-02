import type { Point, Rect } from '../core/geometry.ts';
import { appContentBounds } from '../app-layout.ts';
import { box, findLayout, layout, measureLayout, row } from '../core/layout.ts';
import { uiMetrics } from './metrics.ts';

type RoundedRect = Rect & { cornerRadius: number };
type Size = { width: number; height: number };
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

/** Tooltips sit above the toolbar and stay within both content edges. */
export function layoutActionToolbarTooltip<Action extends string>(
  viewportWidth: number, button: ActionToolbarButton<Action>, contentWidth: number, contentHeight = 14,
): Rect {
  const natural = measureLayout(row([
    box('content', { intrinsic: { width: contentWidth, height: contentHeight } }),
  ], { padding: { left: 8, right: 8, top: 6, bottom: 6 } }));
  const content = appContentBounds(viewportWidth, 0);
  const margin = Math.min(8, content.width / 2);
  const width = Math.min(Math.max(0, content.width - margin * 2), Math.ceil(natural.width));
  const x = Math.max(content.x + margin, Math.min(button.x + button.width / 2 - width / 2, content.x + content.width - margin - width));
  const height = Math.ceil(natural.height);
  return { x, y: Math.max(margin, button.y - uiMetrics.toolbarPadding - 8 - height), width, height };
}

/** Text measurements enter as data; the same row places the label and keycap. */
export function layoutActionToolbarTooltipContents<Action extends string>(
  viewportWidth: number, button: ActionToolbarButton<Action>, labelWidth: number, shortcut?: Size,
): { panel: Rect; label: Rect; shortcut?: Rect } {
  const tree = row([
    box('label', { width: 'fill', intrinsic: { width: labelWidth, height: 14 } }),
    ...(shortcut ? [box('shortcut', { width: shortcut.width, height: shortcut.height })] : []),
  ], { gap: 8, align: 'center', padding: { left: 8, right: 8, top: 6, bottom: 6 } });
  const natural = measureLayout(tree);
  const panel = layoutActionToolbarTooltip(viewportWidth, button, natural.width - 16, natural.height - 12);
  const resolved = layout(tree, panel);
  return {
    panel, label: findLayout(resolved, 'label').bounds,
    ...(shortcut ? { shortcut: findLayout(resolved, 'shortcut').bounds } : {}),
  };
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
