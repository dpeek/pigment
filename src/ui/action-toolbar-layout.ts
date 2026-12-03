import type { Point, Rect } from '../core/geometry.ts';
import { box, findLayout, layout, measureLayout, row } from '../core/layout.ts';
import { resolveIconButtonSize } from './button-size.ts';
import { uiMetrics } from './metrics.ts';

type RoundedRect = Rect & { cornerRadius: number };
export type ActionToolbarButton<Action extends string> = RoundedRect & {
  action: Action;
  /** Contiguous interaction cells; the rounded visual bounds stay separate. */
  hitBounds: Rect;
};
export type ActionToolbarLayout<Action extends string> = {
  panel: RoundedRect;
  /** Separate surfaces share one interaction controller without blocking the gap. */
  panels?: readonly RoundedRect[];
  buttons: ActionToolbarButton<Action>[];
  iconSize: number;
};
export type ActionToolbarGroup<Action extends string> = { actions: readonly Action[]; gapBefore: number };
export type ToolbarCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type ActionToolbarFrameOptions<Action extends string> = {
  edge?: 'top' | 'bottom';
  widths?: Partial<Record<Action, number>>;
  maxScale?: number;
};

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
  return layoutActionToolbarInBounds({ x: 0, y: 0,
    width: Number.isFinite(width) ? Math.max(0, width) : 0,
    height: Number.isFinite(height) ? Math.max(0, height) : 0 }, groups, widths);
}

function usableFrame(frame: Rect): Rect {
  return { x: Number.isFinite(frame.x) ? frame.x : 0, y: Number.isFinite(frame.y) ? frame.y : 0,
    width: Number.isFinite(frame.width) ? Math.max(0, frame.width) : 0,
    height: Number.isFinite(frame.height) ? Math.max(0, frame.height) : 0 };
}

function scaleLimit(maxScale: number): number {
  return Number.isFinite(maxScale) ? Math.max(0, Math.min(1, maxScale)) : 1;
}

function cornerPanel(frame: Rect, width: number, height: number, corner: ToolbarCorner): RoundedRect {
  return { x: frame.x + (corner.endsWith('right') ? frame.width - width : 0),
    y: frame.y + (corner.startsWith('bottom') ? frame.height - height : 0), width, height,
    cornerRadius: Math.min(uiMetrics.toolbarRadius, width / 2, height / 2) };
}

/** Place a toolbar directly on an already-inset frame, without adding another margin. */
export function layoutActionToolbarAtCorner<Action extends string>(
  bounds: Rect, groups: readonly ActionToolbarGroup<Action>[], corner: ToolbarCorner,
  widths: Partial<Record<Action, number>> = {}, maxScale = 1,
): ActionToolbarLayout<Action> {
  const frame = usableFrame(bounds);
  const visible = groups.filter((group) => group.actions.length > 0);
  if (!visible.length) return { panel: cornerPanel(frame, 0, 0, corner), panels: [], buttons: [], iconSize: 0 };
  const { buttonSize, iconSize } = resolveIconButtonSize();
  const naturalWidth = measureLayout(toolbarContent(visible, buttonSize, 1, uiMetrics.toolbarPadding, widths)).width;
  const naturalHeight = buttonSize + 2 * uiMetrics.toolbarPadding;
  const scale = Math.min(scaleLimit(maxScale), frame.width / naturalWidth, frame.height / naturalHeight);
  const panel = cornerPanel(frame, naturalWidth * scale, naturalHeight * scale, corner);
  return resolveToolbarLayout(visible, widths, buttonSize, iconSize, scale, uiMetrics.toolbarPadding * scale, panel);
}

/** Opposite corners share one scale and leave the space between their hit regions open. */
export function layoutSplitActionToolbarInFrame<Action extends string>(
  bounds: Rect, left: readonly ActionToolbarGroup<Action>[], right: readonly ActionToolbarGroup<Action>[],
  options: ActionToolbarFrameOptions<Action> = {},
): ActionToolbarLayout<Action> & { panels: readonly [RoundedRect, RoundedRect] } {
  const frame = usableFrame(bounds), edge = options.edge ?? 'bottom', widths = options.widths ?? {};
  const { buttonSize, iconSize } = resolveIconButtonSize();
  const groups = [left.filter((group) => group.actions.length > 0), right.filter((group) => group.actions.length > 0)] as const;
  const naturalWidths = groups.map((group) => group.length
    ? measureLayout(toolbarContent(group, buttonSize, 1, uiMetrics.toolbarPadding, widths)).width : 0);
  const naturalWidth = naturalWidths[0]! + naturalWidths[1]! + (groups[0].length && groups[1].length ? 16 : 0);
  const naturalHeight = buttonSize + 2 * uiMetrics.toolbarPadding;
  const scale = naturalWidth > 0 ? Math.min(scaleLimit(options.maxScale ?? 1), frame.width / naturalWidth, frame.height / naturalHeight) : 0;
  const parts = groups.map((group, index) => {
    const partScale = group.length ? scale : 0;
    const panel = cornerPanel(frame, naturalWidths[index]! * partScale, naturalHeight * partScale,
      `${edge}-${index === 0 ? 'left' : 'right'}`);
    return resolveToolbarLayout(group, widths, buttonSize, iconSize, partScale, uiMetrics.toolbarPadding * partScale, panel);
  });
  const panels = [parts[0]!.panel, parts[1]!.panel] as const;
  const occupied = panels.filter((panel) => panel.width > 0 && panel.height > 0);
  const panel = occupied.length ? {
    ...occupied[0]!, x: Math.min(...occupied.map((part) => part.x)),
    width: Math.max(...occupied.map((part) => part.x + part.width)) - Math.min(...occupied.map((part) => part.x)),
  } : cornerPanel(frame, 0, 0, `${edge}-left`);
  return { panel, panels, buttons: parts.flatMap((part) => part.buttons), iconSize: iconSize * scale };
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
  return resolveToolbarLayout(groups, widths, buttonSize, iconSize, scale, padding, panel);
}

/** Two bottom-corner surfaces shrink together when their combined width is constrained. */
export function layoutSplitActionToolbarInBounds<Action extends string>(
  content: Rect, left: readonly ActionToolbarGroup<Action>[], right: readonly ActionToolbarGroup<Action>[],
): ActionToolbarLayout<Action> & { panels: readonly [RoundedRect, RoundedRect] } {
  const margin = Math.min(content.width / 2, content.width <= 420 ? 8 : 16);
  const { buttonSize, iconSize } = resolveIconButtonSize();
  const groups = [left, right] as const;
  const widths = groups.map((group) => measureLayout(toolbarContent(group, buttonSize, 1, uiMetrics.toolbarPadding, {})).width);
  const naturalHeight = buttonSize + 2 * uiMetrics.toolbarPadding;
  const scale = Math.min(1, content.height / naturalHeight,
    Math.max(0, content.width - 2 * margin) / (widths[0]! + widths[1]! + 16));
  const padding = uiMetrics.toolbarPadding * scale;
  const height = naturalHeight * scale;
  const y = content.y + Math.max(0, content.height - margin - height);
  const parts = groups.map((group, index) => {
    const width = widths[index]! * scale;
    const panel = {
      x: index === 0 ? content.x + margin : content.x + content.width - margin - width,
      y, width, height,
      cornerRadius: Math.min(uiMetrics.toolbarRadius, width / 2, buttonSize * scale / 2 + padding),
    };
    return resolveToolbarLayout(group, {}, buttonSize, iconSize, scale, padding, panel);
  });
  const panels = [parts[0]!.panel, parts[1]!.panel] as const;
  return {
    panel: { ...panels[0], width: Math.max(0, panels[1].x + panels[1].width - panels[0].x) },
    panels, buttons: parts.flatMap((part) => part.buttons), iconSize: iconSize * scale,
  };
}

function resolveToolbarLayout<Action extends string>(
  groups: readonly ActionToolbarGroup<Action>[], widths: Partial<Record<Action, number>>,
  buttonSize: number, iconSize: number, scale: number, padding: number, panel: RoundedRect,
): ActionToolbarLayout<Action> {
  const tree = toolbarContent(groups, buttonSize, scale, padding, widths);
  const buttonRadius = Math.max(0, panel.cornerRadius - padding);
  const resolved = layout(tree, panel);
  const buttons = groups.flatMap((group) => group.actions).map((action) => {
    const bounds = findLayout(resolved, action).bounds;
    return { action, ...bounds, cornerRadius: Math.min(buttonRadius, bounds.width / 2, bounds.height / 2) };
  });
  return { panel, buttons: buttons.map((button, index) => {
    const previous = buttons[index - 1], next = buttons[index + 1];
    const left = previous ? (previous.x + previous.width + button.x) / 2 : panel.x;
    const right = next ? (button.x + button.width + next.x) / 2 : panel.x + panel.width;
    return { ...button, hitBounds: { x: left, y: panel.y, width: Math.max(0, right - left), height: panel.height } };
  }), iconSize: iconSize * scale };
}

export function containsPoint(rect: Rect, point: Point): boolean {
  return point.x >= rect.x && point.x < rect.x + rect.width
    && point.y >= rect.y && point.y < rect.y + rect.height;
}

export function pickActionToolbarButton<Button extends ActionToolbarButton<string>>(
  current: { buttons: readonly Button[] }, point: Point,
): Button | undefined {
  return current.buttons.find((button) => button.width > 0 && button.height > 0 && containsPoint(button.hitBounds, point));
}
