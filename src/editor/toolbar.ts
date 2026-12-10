import { createActionToolbar } from '../ui/action-toolbar';
import type { Motion } from '../core/motion';
import type { EditorActions, EditorViewState } from './view';
import { isEditorTool, layoutToolbar, toolbarActionAvailable, toolbarIcon, toolbarTooltip } from './toolbar-layout';
import type { ToolbarAction } from './toolbar-layout';
import { metricsRevision } from '../ui/metrics';
import { uiLabelMetricsRevision } from '../ui/text';
import { typographyRevision } from '../ui/typography';
import { fontMetricsRevision } from '../text-metrics';
import { isOrderingAction, LAYER_ORDER_ACTIONS } from './ordering';

const BUTTON_IDS: Record<ToolbarAction, string> = {
  select: 'editor-select-tool', rectangle: 'editor-rectangle-tool', text: 'editor-text-tool', icon: 'editor-icon-tool',
  snap: 'editor-snap',
  frameSelection: 'editor-frame-selection', unframeSelection: 'editor-unframe-selection',
  duplicate: 'editor-duplicate', delete: 'editor-delete',
  'send-to-back': 'editor-send-to-back', 'send-backward': 'editor-send-backward',
  'bring-forward': 'editor-bring-forward', 'bring-to-front': 'editor-bring-to-front',
  undo: 'editor-undo', redo: 'editor-redo', reset: 'editor-reset',
};

/** Two editor surfaces share pointer ownership, keyboard navigation, and tooltips. */
export function createToolbar(surface: HTMLElement, actions: EditorActions, motion?: Motion, resetViewOnly = false) {
  let state: EditorViewState = { canUndo: false, canRedo: false, hasSelection: false,
    selectionCount: 0, tool: 'select', snapEnabled: true, gesture: null };
  let cached: ReturnType<typeof layoutToolbar> | undefined;
  let layoutKey = '';
  function layout() {
    const { clientWidth, clientHeight } = surface;
    const key = `${clientWidth},${clientHeight},${metricsRevision()},${typographyRevision()},${fontMetricsRevision},${uiLabelMetricsRevision}`;
    if (!cached || layoutKey !== key) {
      cached = layoutToolbar(clientWidth, clientHeight, state);
      layoutKey = key;
    }
    return cached;
  }
  const apple = /Mac|iPhone|iPad|iPod/.test(navigator.platform);
  const buttons = new Map((Object.keys(BUTTON_IDS) as ToolbarAction[]).map((action) =>
    [action, document.getElementById(BUTTON_IDS[action]) as HTMLButtonElement]));
  buttons.get('duplicate')!.setAttribute('aria-keyshortcuts', `${apple ? 'Meta' : 'Control'}+D`);
  buttons.get('unframeSelection')!.setAttribute('aria-keyshortcuts', `${apple ? 'Meta' : 'Control'}+Shift+G`);
  for (const action of LAYER_ORDER_ACTIONS) {
    const bracket = action === 'send-to-back' || action === 'send-backward' ? '[' : ']';
    const shift = action === 'send-to-back' || action === 'bring-to-front' ? 'Shift+' : '';
    buttons.get(action)!.setAttribute('aria-keyshortcuts', `${apple ? 'Meta' : 'Control'}+${shift}${bracket}`);
  }
  const toolbar = createActionToolbar(surface, {
    id: 'ui-toolbar', buttons, defaultAction: 'select', motion,
    nativeActions: ['duplicate'],
    semanticGroups: [document.getElementById('editor-toolbar')!, document.getElementById('editor-selection-toolbar')!],
    layout,
    activate(action) {
      if (isEditorTool(action)) actions.setTool(action);
      else if (isOrderingAction(action)) actions.order(action);
      else if (action === 'snap') actions.toggleSnap();
      else if (action === 'delete') actions.deleteSelection();
      else actions[action]();
    },
  });
  return {
    layout,
    update(next: EditorViewState, blocked = false) {
      cached = undefined;
      state = next;
      toolbar.update([...buttons.keys()].map((action) => ({
        action, icon: toolbarIcon(action), ...toolbarTooltip(action, apple),
        ...(action === 'reset' && resetViewOnly ? { label: 'Reset view' } : {}),
        selected: isEditorTool(action) ? action === state.tool : action === 'snap' ? state.snapEnabled : undefined,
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
