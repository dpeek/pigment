import { createActionToolbar } from '../ui/action-toolbar';
import type { Motion } from '../core/motion';
import type { EditorActions, EditorViewState } from './view';
import { isEditorTool, layoutToolbar, toolbarActionAvailable, toolbarIcon, toolbarTooltip } from './toolbar-layout';
import type { ToolbarAction } from './toolbar-layout';
import { isOrderingAction, LAYER_ORDER_ACTIONS } from './ordering';

const BUTTON_IDS: Record<ToolbarAction, string> = {
  select: 'editor-select-tool', rectangle: 'editor-rectangle-tool', text: 'editor-text-tool', icon: 'editor-icon-tool',
  frameSelection: 'editor-frame-selection', unframeSelection: 'editor-unframe-selection',
  duplicate: 'editor-duplicate', delete: 'editor-delete',
  'send-to-back': 'editor-send-to-back', 'send-backward': 'editor-send-backward',
  'bring-forward': 'editor-bring-forward', 'bring-to-front': 'editor-bring-to-front',
  undo: 'editor-undo', redo: 'editor-redo', reset: 'editor-reset',
};

/** Two editor surfaces share pointer ownership, keyboard navigation, and tooltips. */
export function createToolbar(surface: SVGSVGElement, actions: EditorActions, motion?: Motion) {
  let state: EditorViewState = { canUndo: false, canRedo: false, hasSelection: false,
    selectionCount: 0, tool: 'select', gesture: null };
  const apple = /Mac|iPhone|iPad|iPod/.test(navigator.platform);
  const buttons = new Map((Object.keys(BUTTON_IDS) as ToolbarAction[]).map((action) =>
    [action, document.getElementById(BUTTON_IDS[action]) as HTMLButtonElement]));
  buttons.get('unframeSelection')!.setAttribute('aria-keyshortcuts', `${apple ? 'Meta' : 'Control'}+Shift+G`);
  for (const action of LAYER_ORDER_ACTIONS) {
    const bracket = action === 'send-to-back' || action === 'send-backward' ? '[' : ']';
    const shift = action === 'send-to-back' || action === 'bring-to-front' ? 'Shift+' : '';
    buttons.get(action)!.setAttribute('aria-keyshortcuts', `${apple ? 'Meta' : 'Control'}+${shift}${bracket}`);
  }
  const toolbar = createActionToolbar(surface, {
    id: 'ui-toolbar', buttons, defaultAction: 'select', motion,
    layout: () => layoutToolbar(surface.clientWidth, surface.clientHeight, state),
    activate(action) {
      if (isEditorTool(action)) actions.setTool(action);
      else if (isOrderingAction(action)) actions.order(action);
      else if (action === 'delete') actions.deleteSelection();
      else actions[action]();
    },
  });
  return {
    update(next: EditorViewState, blocked = false) {
      state = next;
      toolbar.update([...buttons.keys()].map((action) => ({
        action, icon: toolbarIcon(action), ...toolbarTooltip(action, apple),
        selected: isEditorTool(action) ? action === state.tool : undefined,
        hidden: !toolbarActionAvailable(action, state),
      })), blocked || state.gesture !== null);
    },
    hit: toolbar.hit,
    clearHover: toolbar.clearHover,
    handlePointer: toolbar.handlePointer,
    get overlay() { return toolbar.overlay; },
    destroy: toolbar.destroy,
  };
}
