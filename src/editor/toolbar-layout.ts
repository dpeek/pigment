import type { Point } from '../core/geometry.ts';
import type { IconId } from '../icons/index.ts';
import { layoutSplitActionToolbarInFrame, pickActionToolbarButton } from '../ui/action-toolbar-layout.ts';
import type { ActionToolbarButton, ActionToolbarGroup, ActionToolbarLayout } from '../ui/action-toolbar-layout.ts';
import { toolbarFrameScale } from '../app-layout.ts';
import { layoutEditorTopChrome } from './top-chrome-layout.ts';
import { isOrderingAction, LAYER_ORDER_ACTIONS, LAYER_ORDER_LABELS, layerOrderShortcut } from './ordering.ts';
import type { OrderingAction } from './ordering.ts';
export { containsPoint } from '../ui/action-toolbar-layout.ts';

const TOOL_SHORTCUTS = { select: 'V', rectangle: 'R', text: 'T', icon: 'I' } as const;
export type EditorTool = keyof typeof TOOL_SHORTCUTS;
const TOOLS = Object.keys(TOOL_SHORTCUTS) as EditorTool[];
export type ToolbarAction = EditorTool | OrderingAction | 'frameSelection' | 'unframeSelection' | 'duplicate' | 'delete' | 'undo' | 'redo' | 'reset';
export type ToolbarButton = ActionToolbarButton<ToolbarAction> & { icon: IconId; label: string };
export type ToolbarLayout = Omit<ActionToolbarLayout<ToolbarAction>, 'buttons' | 'panels'> & {
  buttons: ToolbarButton[];
  panels: readonly [ActionToolbarLayout<ToolbarAction>['panel'], ActionToolbarLayout<ToolbarAction>['panel']];
};
export type ToolbarAvailability = {
  hasSelection?: boolean;
  canFrameSelection?: boolean;
  canUnframeSelection?: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  ordering?: Partial<Record<OrderingAction, boolean>>;
  tool?: EditorTool;
};

export function toolbarActionAvailable(action: ToolbarAction, state: ToolbarAvailability): boolean {
  if (isOrderingAction(action)) return !!state.hasSelection && (!state.tool || state.tool === 'select') && state.ordering?.[action] === true;
  if (action === 'frameSelection') return !!state.hasSelection && !!state.canFrameSelection;
  if (action === 'unframeSelection') return !!state.hasSelection && !!state.canUnframeSelection;
  if (action === 'duplicate' || action === 'delete') return !!state.hasSelection;
  if (action === 'undo') return !!state.canUndo;
  if (action === 'redo') return !!state.canRedo;
  return true;
}

/** Modes stay bottom left; available selection and history actions stay bottom right. */
export function layoutToolbar(viewportWidth: number, viewportHeight: number, state: ToolbarAvailability = {}): ToolbarLayout {
  const { toolbarFrame } = layoutEditorTopChrome(viewportWidth, viewportHeight);
  const selection = (['frameSelection', 'unframeSelection', 'duplicate', 'delete'] as const)
    .filter((action) => toolbarActionAvailable(action, state));
  const history = (['undo', 'redo', 'reset'] as const).filter((action) => toolbarActionAvailable(action, state));
  const ordering = LAYER_ORDER_ACTIONS.filter((action) => toolbarActionAvailable(action, state));
  const actions: ActionToolbarGroup<ToolbarAction>[] = [
    ...(selection.length ? [{ actions: selection, gapBefore: 0 }] : []),
    ...(ordering.length ? [{ actions: ordering, gapBefore: selection.length ? 8 : 0 }] : []),
    { actions: history, gapBefore: selection.length || ordering.length ? 8 : 0 },
  ];
  const current = layoutSplitActionToolbarInFrame(toolbarFrame, [{ actions: TOOLS, gapBefore: 0 }], actions,
    { maxScale: toolbarFrameScale(toolbarFrame) });
  return { ...current, buttons: current.buttons.map((button) => ({
    ...button, icon: toolbarIcon(button.action), label: LABELS[button.action],
  })) };
}

const LABELS: Record<ToolbarAction, string> = {
  ...LAYER_ORDER_LABELS,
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
  if (isOrderingAction(action)) return { label: LABELS[action], shortcut: layerOrderShortcut(action, apple) };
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
  return pickActionToolbarButton(layout, point);
}
