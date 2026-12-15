import { createActionToolbar } from "../ui/action-toolbar";
import type { ActionToolbarLayout } from "../ui/action-toolbar-layout";
import type { EditorOptions } from "./editor";
import type { EditorActions, EditorViewState } from "./view";
import {
  isEditorTool,
  layoutToolbar,
  MODE_ACTIONS,
  toolbarActionAvailable,
  toolbarIcon,
  toolbarTooltip,
} from "./toolbar-layout";
import type { ToolbarAction, ToolbarAvailability } from "./toolbar-layout";
import { metricsRevision } from "../ui/metrics";
import { uiLabelMetricsRevision } from "../ui/text";
import { typographyRevision } from "../ui/typography";
import { fontMetricsRevision } from "../text-metrics";
import { isOrderingAction, LAYER_ORDER_ACTIONS } from "./ordering";

const BUTTON_IDS: Record<ToolbarAction, string> = {
  select: "editor-select-tool",
  rectangle: "editor-rectangle-tool",
  text: "editor-text-tool",
  icon: "editor-icon-tool",
  insertSelect: "editor-insert-select",
  insertCheckbox: "editor-insert-checkbox",
  insertTextInput: "editor-insert-text-input",
  insertButton: "editor-insert-button",
  insertField: "editor-insert-field",
  snap: "editor-snap",
  preview: "editor-preview",
  frameSelection: "editor-frame-selection",
  unframeSelection: "editor-unframe-selection",
  duplicate: "editor-duplicate",
  delete: "editor-delete",
  "send-to-back": "editor-send-to-back",
  "send-backward": "editor-send-backward",
  "bring-forward": "editor-bring-forward",
  "bring-to-front": "editor-bring-to-front",
  undo: "editor-undo",
  redo: "editor-redo",
  reset: "editor-reset",
};

/** Both editor toolbars use icon-only native buttons in visual navigation order. */
export function createToolbar(
  surface: HTMLElement,
  actions: EditorActions,
  options: EditorOptions,
) {
  const modes = document.getElementById("editor-toolbar")!;
  const preview = options.preview;
  const availability = {
    canInsertComponents: !!options.board,
    canPreview: !!preview,
  };
  let state: EditorViewState & ToolbarAvailability = {
    canUndo: false,
    canRedo: false,
    hasSelection: false,
    selectionCount: 0,
    tool: "select",
    snapEnabled: true,
    gesture: null,
    ...availability,
  };
  let previewing = false;
  let cached: ReturnType<typeof layoutToolbar> | undefined;
  let previewLayout: ActionToolbarLayout<ToolbarAction> | undefined;
  let layoutKey = "";
  function layout() {
    const { clientWidth, clientHeight } = previewing ? modes : surface;
    const key = `${clientWidth},${clientHeight},${metricsRevision()},${typographyRevision()},${fontMetricsRevision},${uiLabelMetricsRevision}`;
    if (!cached || layoutKey !== key) {
      cached = layoutToolbar(clientWidth, clientHeight, state);
      const panel = cached.panels[0];
      previewLayout = previewing
        ? {
            panel,
            orientation: "horizontal",
            iconSize: cached.iconSize,
            buttons: cached.buttons.filter(({ action }) =>
              MODE_ACTIONS.some((mode) => mode === action),
            ),
          }
        : undefined;
      layoutKey = key;
    }
    return cached;
  }
  const apple = /Mac|iPhone|iPad|iPod/.test(navigator.platform);
  const buttons = new Map(
    (Object.keys(BUTTON_IDS) as ToolbarAction[])
      .filter((action) => action !== "preview" || availability.canPreview)
      .filter(
        (action) =>
          !action.startsWith("insert") || availability.canInsertComponents,
      )
      .map((action) => [
        action,
        document.getElementById(BUTTON_IDS[action]) as HTMLButtonElement,
      ]),
  );
  buttons
    .get("duplicate")!
    .setAttribute("aria-keyshortcuts", `${apple ? "Meta" : "Control"}+D`);
  buttons
    .get("unframeSelection")!
    .setAttribute("aria-keyshortcuts", `${apple ? "Meta" : "Control"}+Shift+G`);
  for (const action of LAYER_ORDER_ACTIONS) {
    const bracket =
      action === "send-to-back" || action === "send-backward" ? "[" : "]";
    const shift =
      action === "send-to-back" || action === "bring-to-front" ? "Shift+" : "";
    buttons
      .get(action)!
      .setAttribute(
        "aria-keyshortcuts",
        `${apple ? "Meta" : "Control"}+${shift}${bracket}`,
      );
  }
  const toolbar = createActionToolbar(surface, {
    id: "ui-toolbar",
    buttons,
    defaultAction: "select",
    motion: options.motion,
    input: "native",
    semanticGroups: [
      modes,
      document.getElementById("editor-selection-toolbar")!,
    ],
    layout() {
      const full = layout();
      return previewLayout ?? full;
    },
    activate(action) {
      if (isEditorTool(action)) actions.setTool(action);
      else if (isOrderingAction(action)) actions.order(action);
      else if (action === "snap") actions.toggleSnap();
      else if (action === "preview") preview?.toggle();
      else if (action === "delete") actions.deleteSelection();
      else actions[action]();
    },
  });
  return {
    layout,
    update(next: EditorViewState, blocked = false) {
      cached = undefined;
      state = { ...next, ...availability };
      previewing = !!preview?.zoomControls();
      modes.hidden = state.active === false && !previewing;
      toolbar.update(
        [...buttons.keys()].map((action) => ({
          action,
          icon: toolbarIcon(action),
          ...toolbarTooltip(action, apple),
          ...(action === "reset" && options.board
            ? { label: "Reset view" }
            : {}),
          selected:
            action === "preview"
              ? previewing
              : isEditorTool(action)
                ? !previewing && action === state.tool
                : action === "snap"
                  ? !previewing && state.snapEnabled && !state.snapBypassed
                  : undefined,
          disabled: previewing && action !== "preview",
          hidden: !toolbarActionAvailable(action, state),
        })),
        !previewing && (blocked || state.gesture !== null),
      );
    },
    hit: toolbar.hit,
    clearHover: toolbar.clearHover,
    handlePointer: toolbar.handlePointer,
    get overlay() {
      return toolbar.overlay;
    },
    destroy: toolbar.destroy,
  };
}
