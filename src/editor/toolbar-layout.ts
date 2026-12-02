import type { Point } from '../core/geometry.ts';
import type { IconId } from '../icons/index.ts';
import { containsPoint, layoutActionToolbar } from '../ui/action-toolbar-layout.ts';
import type { ActionToolbarButton, ActionToolbarGroup, ActionToolbarLayout } from '../ui/action-toolbar-layout.ts';
import { appWorkspaceBounds } from '../app-layout.ts';
export { containsPoint } from '../ui/action-toolbar-layout.ts';

const TOOL_SHORTCUTS = { select: 'V', rectangle: 'R', text: 'T', icon: 'I' } as const;
export type EditorTool = keyof typeof TOOL_SHORTCUTS;
const TOOLS = Object.keys(TOOL_SHORTCUTS) as EditorTool[];
export type ToolbarAction = EditorTool | 'frameSelection' | 'unframeSelection' | 'duplicate' | 'delete' | 'undo' | 'redo' | 'reset';
export type ToolbarButton = ActionToolbarButton<ToolbarAction> & { icon: IconId; label: string };
export type ToolbarLayout = Omit<ActionToolbarLayout<ToolbarAction>, 'buttons'> & { buttons: ToolbarButton[] };

function actionGroups(hasSelection: boolean): ActionToolbarGroup<ToolbarAction>[] {
  return [
    { actions: TOOLS, gapBefore: 0 },
    ...(hasSelection ? [{ actions: ['frameSelection', 'unframeSelection', 'duplicate', 'delete'] as const, gapBefore: 12 }] : []),
    { actions: ['undo', 'redo', 'reset'], gapBefore: 8 },
  ];
}

/** A bottom-centered screen-space row that shrinks to fit narrower viewports. */
export function layoutToolbar(viewportWidth: number, viewportHeight: number, hasSelection = false): ToolbarLayout {
  const workspace = appWorkspaceBounds(viewportWidth, viewportHeight);
  const current = layoutActionToolbar(workspace.x + workspace.width, viewportHeight, actionGroups(hasSelection));
  return { ...current, buttons: current.buttons.map((button) => ({
    ...button, icon: toolbarIcon(button.action), label: LABELS[button.action],
  })) };
}

const LABELS: Record<ToolbarAction, string> = {
  select: 'Select', rectangle: 'Rectangle', text: 'Text', icon: 'Icon',
  frameSelection: 'Frame selection', unframeSelection: 'Unframe selection', duplicate: 'Duplicate', delete: 'Delete',
  undo: 'Undo', redo: 'Redo', reset: 'Reset',
};

export function toolbarIcon(action: ToolbarAction): IconId {
  return action === 'icon' ? 'icons' : action === 'frameSelection' ? 'frame'
    : action === 'unframeSelection' ? 'unframe' : action;
}

export function isEditorTool(action: ToolbarAction): action is EditorTool {
  return Object.hasOwn(TOOL_SHORTCUTS, action);
}

export function toolForKey(key: string): EditorTool | undefined {
  const shortcut = key.toUpperCase();
  return TOOLS.find((tool) => TOOL_SHORTCUTS[tool] === shortcut);
}

/** The displayed shortcut matches the editor's existing action bindings. */
export function toolbarTooltip(action: ToolbarAction, apple: boolean): { label: string; shortcut?: string } {
  const shortcuts: Partial<Record<ToolbarAction, string>> = {
    ...TOOL_SHORTCUTS,
    frameSelection: apple ? '⌥⌘G' : 'Ctrl+Alt+G',
    unframeSelection: apple ? '⇧⌘G' : 'Ctrl+Shift+G',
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
