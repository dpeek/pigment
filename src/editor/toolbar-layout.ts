import type { Point } from '../core/geometry.ts';
import type { IconId } from '../icons/index.ts';
import { containsPoint, layoutActionToolbar } from '../ui/action-toolbar-layout.ts';
import type { ActionToolbarButton, ActionToolbarGroup, ActionToolbarLayout } from '../ui/action-toolbar-layout.ts';
import { appWorkspaceBounds } from '../app-layout.ts';
export { containsPoint, layoutActionToolbarTooltip as layoutToolbarTooltip,
  layoutActionToolbarTooltipContents as layoutToolbarTooltipContents } from '../ui/action-toolbar-layout.ts';

export type ToolbarAction = 'select' | 'rectangle' | 'duplicate' | 'delete' | 'undo' | 'redo' | 'reset';
export type ToolbarButton = ActionToolbarButton<ToolbarAction> & { icon: IconId; label: string };
export type ToolbarLayout = Omit<ActionToolbarLayout<ToolbarAction>, 'buttons'> & { buttons: ToolbarButton[] };

function actionGroups(hasSelection: boolean): ActionToolbarGroup<ToolbarAction>[] {
  return [
    { actions: ['select', 'rectangle'], gapBefore: 0 },
    ...(hasSelection ? [{ actions: ['duplicate', 'delete'] as const, gapBefore: 12 }] : []),
    { actions: ['undo', 'redo', 'reset'], gapBefore: 8 },
  ];
}

/** A bottom-centered screen-space row that shrinks to fit narrower viewports. */
export function layoutToolbar(viewportWidth: number, viewportHeight: number, hasSelection = false): ToolbarLayout {
  const workspace = appWorkspaceBounds(viewportWidth, viewportHeight);
  const current = layoutActionToolbar(workspace.x + workspace.width, viewportHeight, actionGroups(hasSelection));
  return { ...current, buttons: current.buttons.map((button) => ({
    ...button, icon: button.action, label: LABELS[button.action],
  })) };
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

export function pickToolbarButton(layout: ToolbarLayout, point: Point): ToolbarButton | undefined {
  return layout.buttons.find((button) => containsPoint(button, point));
}
