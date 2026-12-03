import { createActionToolbar } from '../ui/action-toolbar';
import type { Motion } from '../core/motion';
import type { EditorActions, EditorViewState } from './view';
import { isEditorTool, layoutToolbar, toolbarIcon, toolbarTooltip } from './toolbar-layout';
import type { ToolbarAction } from './toolbar-layout';

const BUTTON_IDS: Record<ToolbarAction, string> = {
  select: 'editor-select-tool', rectangle: 'editor-rectangle-tool', text: 'editor-text-tool', icon: 'editor-icon-tool',
  frameSelection: 'editor-frame-selection', unframeSelection: 'editor-unframe-selection',
  duplicate: 'editor-duplicate', delete: 'editor-delete',
  undo: 'editor-undo', redo: 'editor-redo', reset: 'editor-reset',
};

/** Rectangle-editor actions use the same floating toolbar as the icon path editor. */
export function createToolbar(surface: SVGSVGElement, actions: EditorActions, motion?: Motion) {
  let state: EditorViewState = { canUndo: false, canRedo: false, hasSelection: false,
    selectionCount: 0, tool: 'select', gesture: null };
  const apple = /Mac|iPhone|iPad|iPod/.test(navigator.platform);
  const buttons = new Map((Object.keys(BUTTON_IDS) as ToolbarAction[]).map((action) =>
    [action, document.getElementById(BUTTON_IDS[action]) as HTMLButtonElement]));
  buttons.get('unframeSelection')!.setAttribute('aria-keyshortcuts', `${apple ? 'Meta' : 'Control'}+Shift+G`);
  const toolbar = createActionToolbar(surface, {
    id: 'ui-toolbar', buttons, defaultAction: 'select', motion,
    layout: () => layoutToolbar(surface.clientWidth, surface.clientHeight, state.hasSelection),
    activate(action) {
      if (isEditorTool(action)) actions.setTool(action);
      else if (action === 'delete') actions.deleteSelection();
      else actions[action]();
    },
  });
  return {
    update(next: EditorViewState) {
      state = next;
      toolbar.update([...buttons.keys()].map((action) => ({
        action, icon: toolbarIcon(action), ...toolbarTooltip(action, apple),
        selected: isEditorTool(action) ? action === state.tool : undefined,
        hidden: (action === 'frameSelection' || action === 'unframeSelection' || action === 'duplicate' || action === 'delete') && !state.hasSelection,
        disabled: action === 'frameSelection' ? !state.canFrameSelection
          : action === 'unframeSelection' ? !state.canUnframeSelection
          : action === 'undo' ? !state.canUndo : action === 'redo' ? !state.canRedo : false,
      })), state.gesture !== null);
    },
    hit: toolbar.hit,
    clearHover: toolbar.clearHover,
    handlePointer: toolbar.handlePointer,
    get overlay() { return toolbar.overlay; },
    destroy: toolbar.destroy,
  };
}
