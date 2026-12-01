import type { Point, Rect } from '../core/geometry.ts';
import { box, findLayout, layout, measureLayout, row } from '../core/layout.ts';

export type ToolbarAction = 'select' | 'rectangle' | 'duplicate' | 'delete' | 'undo' | 'redo' | 'reset';
type RoundedRect = Rect & { cornerRadius: number };
export type ToolbarButton = RoundedRect & { action: ToolbarAction; label: string };
export type ToolbarLayout = { panel: RoundedRect; buttons: ToolbarButton[]; iconSize: number };
type Size = { width: number; height: number };
type ActionGroup = { actions: readonly ToolbarAction[]; gapBefore: number };

function actionGroups(hasSelection: boolean): ActionGroup[] {
  return [
    { actions: ['select', 'rectangle'], gapBefore: 0 },
    ...(hasSelection ? [{ actions: ['duplicate', 'delete'] as const, gapBefore: 12 }] : []),
    { actions: ['undo', 'redo', 'reset'], gapBefore: 8 },
  ];
}

function toolbarContent(groups: readonly ActionGroup[], scale: number, padding = 0) {
  return row(groups.map((group) => row(group.actions.map((action) =>
    box(action, { width: 32 * scale, height: 32 * scale }),
  ), { gap: 4 * scale, padding: { left: group.gapBefore * scale } })), { padding });
}

/** A bottom-centered screen-space row that shrinks to fit narrower viewports. */
export function layoutToolbar(viewportWidth: number, viewportHeight: number, hasSelection = false): ToolbarLayout {
  const compact = viewportWidth <= 420;
  const margin = compact ? 8 : 16;
  const groups = actionGroups(hasSelection);
  const natural = measureLayout(toolbarContent(groups, 1));
  const panelWidth = Math.min(natural.width + 14, Math.max(0, viewportWidth - margin * 2));
  const padding = Math.min(7, panelWidth / 2);
  const available = Math.max(0, panelWidth - padding * 2);
  const scale = Math.min(1, available / natural.width);
  const buttonSize = 32 * scale;
  const tree = toolbarContent(groups, scale, padding);
  const panelHeight = measureLayout(tree).height;
  const panel = {
    x: (viewportWidth - panelWidth) / 2, y: Math.max(0, viewportHeight - margin - panelHeight), width: panelWidth, height: panelHeight,
    cornerRadius: Math.min(10, panelWidth / 2, buttonSize / 2 + padding),
  };
  // Insetting both the bounds and radius keeps the nested corner centers aligned.
  const buttonRadius = Math.max(0, panel.cornerRadius - padding);
  const resolved = layout(tree, panel);
  const buttons = groups.flatMap((group) => group.actions).map((action) => ({
    action, label: LABELS[action], ...findLayout(resolved, action).bounds, cornerRadius: buttonRadius,
  }));
  return { panel, buttons, iconSize: 20 * scale };
}

const LABELS: Record<ToolbarAction, string> = {
  select: 'Select', rectangle: 'Rectangle', duplicate: 'Duplicate', delete: 'Delete',
  undo: 'Undo', redo: 'Redo', reset: 'Reset',
};

/** The displayed shortcut matches the editor's existing action bindings. */
export function toolbarTooltip(action: ToolbarAction, apple: boolean): { label: string; shortcut?: string } {
  const shortcuts: Partial<Record<ToolbarAction, string>> = {
    select: 'V', rectangle: 'R',
    duplicate: apple ? '⌘D' : 'Ctrl+D',
    delete: apple ? '⌫' : 'Delete',
    undo: apple ? '⌘Z' : 'Ctrl+Z',
    redo: apple ? '⇧⌘Z' : 'Ctrl+Shift+Z',
  };
  return { label: LABELS[action], shortcut: shortcuts[action] };
}

/** Tooltips sit above the toolbar and stay within the viewport at either edge. */
export function layoutToolbarTooltip(
  viewportWidth: number, button: ToolbarButton, contentWidth: number, contentHeight = 14,
): Rect {
  const natural = measureLayout(row([
    box('content', { intrinsic: { width: contentWidth, height: contentHeight } }),
  ], { padding: { left: 8, right: 8, top: 6, bottom: 6 } }));
  const margin = Math.min(8, viewportWidth / 2);
  const width = Math.min(Math.max(0, viewportWidth - margin * 2), Math.ceil(natural.width));
  const x = Math.max(margin, Math.min(button.x + button.width / 2 - width / 2, viewportWidth - margin - width));
  const height = Math.ceil(natural.height);
  return { x, y: Math.max(margin, button.y - 7 - 8 - height), width, height };
}

/** Text measurements enter as data; the same row places the label and keycap. */
export function layoutToolbarTooltipContents(
  viewportWidth: number, button: ToolbarButton, labelWidth: number, shortcut?: Size,
): { panel: Rect; label: Rect; shortcut?: Rect } {
  const tree = row([
    box('label', { width: 'fill', intrinsic: { width: labelWidth, height: 14 } }),
    ...(shortcut ? [box('shortcut', { width: shortcut.width, height: shortcut.height })] : []),
  ], { gap: 8, align: 'center', padding: { left: 8, right: 8, top: 6, bottom: 6 } });
  const natural = measureLayout(tree);
  const panel = layoutToolbarTooltip(viewportWidth, button, natural.width - 16, natural.height - 12);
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

export function pickToolbarButton(layout: ToolbarLayout, point: Point): ToolbarButton | undefined {
  return layout.buttons.find((button) => containsPoint(button, point));
}
