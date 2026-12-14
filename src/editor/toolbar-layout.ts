import type { Point, Rect } from "../core/geometry.ts";
import type { IconId } from "../icons/index.ts";
import { pickActionToolbarButton } from "../ui/action-toolbar-layout.ts";
import type {
  ActionToolbarButton,
  ActionToolbarGroup,
  ActionToolbarLayout,
} from "../ui/action-toolbar-layout.ts";
import {
  isCompactAccordionViewport,
  accordionHeaderHeight,
  ACCORDION_PANEL_INSET,
} from "../ui/accordion-layout.ts";
import { inspectorLabelStyle } from "../ui/typography.ts";
import {
  EDITOR_PANEL_GAP,
  layoutEditorActionToolbars,
} from "./top-chrome-layout.ts";
import {
  isOrderingAction,
  LAYER_ORDER_ACTIONS,
  LAYER_ORDER_LABELS,
  layerOrderShortcut,
} from "./ordering.ts";
import type { OrderingAction } from "./ordering.ts";
export { containsPoint } from "../ui/action-toolbar-layout.ts";

const TOOL_SHORTCUTS = {
  select: "V",
  rectangle: "R",
  text: "T",
  icon: "I",
} as const;
export type EditorTool = keyof typeof TOOL_SHORTCUTS;
const TOOLS = Object.keys(TOOL_SHORTCUTS) as EditorTool[];
export const MODE_ACTIONS = [
  ...TOOLS,
  "insertSelect",
  "insertCheckbox",
  "insertTextInput",
  "insertField",
  "insertButton",
  "snap",
  "preview",
] as const;
export type ToolbarAction =
  | (typeof MODE_ACTIONS)[number]
  | OrderingAction
  | "frameSelection"
  | "unframeSelection"
  | "duplicate"
  | "delete"
  | "undo"
  | "redo"
  | "reset";
export type ToolbarButton = ActionToolbarButton<ToolbarAction> & {
  icon: IconId;
  label: string;
};
export type EditorSidebarBounds = {
  layersViewport: Rect;
  panelViewport: Rect;
  popoverViewport?: Rect;
};
export type ToolbarLayout = Omit<
  ActionToolbarLayout<ToolbarAction>,
  "buttons" | "panels"
> &
  EditorSidebarBounds & {
    buttons: ToolbarButton[];
    panels: readonly [
      ActionToolbarLayout<ToolbarAction>["panel"],
      ActionToolbarLayout<ToolbarAction>["panel"],
    ];
  };
export type ToolbarAvailability = {
  hasSelection?: boolean;
  canFrameSelection?: boolean;
  canUnframeSelection?: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  canInsertComponents?: boolean;
  canPreview?: boolean;
  ordering?: Partial<Record<OrderingAction, boolean>>;
  tool?: EditorTool;
};

export function toolbarActionAvailable(
  action: ToolbarAction,
  state: ToolbarAvailability,
): boolean {
  if (action.startsWith("insert")) return !!state.canInsertComponents;
  if (action === "preview") return !!state.canPreview;
  if (isOrderingAction(action))
    return (
      !!state.hasSelection &&
      (!state.tool || state.tool === "select") &&
      state.ordering?.[action] === true
    );
  if (action === "frameSelection")
    return !!state.hasSelection && !!state.canFrameSelection;
  if (action === "unframeSelection")
    return !!state.hasSelection && !!state.canUnframeSelection;
  if (action === "duplicate" || action === "delete")
    return !!state.hasSelection;
  if (action === "undo") return !!state.canUndo;
  if (action === "redo") return !!state.canRedo;
  return true;
}

/** Modes stay bottom left; available selection and history actions stay bottom right. */
export function layoutToolbar(
  viewportWidth: number,
  viewportHeight: number,
  state: ToolbarAvailability = {},
): ToolbarLayout {
  const modesActions = MODE_ACTIONS.filter((action) =>
    toolbarActionAvailable(action, state),
  );
  const selection = (
    ["frameSelection", "unframeSelection", "duplicate", "delete"] as const
  ).filter((action) => toolbarActionAvailable(action, state));
  const history = (["undo", "redo", "reset"] as const).filter((action) =>
    toolbarActionAvailable(action, state),
  );
  const ordering = LAYER_ORDER_ACTIONS.filter((action) =>
    toolbarActionAvailable(action, state),
  );
  const actions: ActionToolbarGroup<ToolbarAction>[] = [
    ...(selection.length ? [{ actions: selection, gapBefore: 0 }] : []),
    ...(ordering.length
      ? [{ actions: ordering, gapBefore: selection.length ? 8 : 0 }]
      : []),
    {
      actions: history,
      gapBefore: selection.length || ordering.length ? 8 : 0,
    },
  ];
  const compact = isCompactAccordionViewport(viewportWidth);
  const {
    toolbar,
    panelViewport: right,
    navigation,
    toolbarFrame,
    zoomBounds,
  } = layoutEditorActionToolbars(
    viewportWidth,
    viewportHeight,
    [{ actions: modesActions, gapBefore: 0 }],
    actions,
  );
  const [modes, actionPanel] = toolbar.panels;
  const gap = EDITOR_PANEL_GAP;
  const header =
    accordionHeaderHeight(inspectorLabelStyle) + 2 * ACCORDION_PANEL_INSET;
  // Leave room to work on the canvas between two expanded panels on tablets.
  const panelWidth = compact
    ? Math.min(header, toolbarFrame.width / 2)
    : Math.min(right.width, Math.max(0, (toolbarFrame.width - 160) / 2));
  const outerRight = right.x + right.width;
  const panelViewport = {
    ...right,
    x: outerRight - panelWidth,
    width: panelWidth,
  };
  const zoomClearance =
    compact && zoomBounds.x < toolbarFrame.x + panelWidth + gap ? right.y : 0;
  const y = Math.min(
    modes.y,
    Math.max(navigation.y + navigation.height + gap, zoomClearance),
  );
  const bottom = Math.max(y, modes.y - gap);
  const layersViewport = {
    x: toolbarFrame.x,
    y,
    width: panelWidth,
    height: bottom - y,
  };
  let popoverViewport: Rect | undefined;
  if (compact) {
    // The two icon triggers and vertical actions stay reachable beside either popover.
    const leftInset = Math.min(
      header,
      layersViewport.width,
      layersViewport.height,
    );
    const rightInset = Math.max(
      Math.min(header, panelViewport.width, panelViewport.height),
      actionPanel.width,
    );
    const x = layersViewport.x + leftInset + gap;
    const top = Math.max(layersViewport.y, panelViewport.y);
    const end = outerRight - rightInset - gap;
    popoverViewport = {
      x: Math.min(x, outerRight),
      y: top,
      width: Math.max(0, end - x),
      height: Math.max(0, bottom - top),
    };
  }
  return {
    ...toolbar,
    layersViewport,
    panelViewport,
    popoverViewport,
    buttons: toolbar.buttons.map((button) => ({
      ...button,
      icon: toolbarIcon(button.action),
      label: LABELS[button.action],
    })),
  };
}

const LABELS: Record<ToolbarAction, string> = {
  ...LAYER_ORDER_LABELS,
  select: "Select",
  rectangle: "Rectangle",
  text: "Text",
  icon: "Icon",
  insertSelect: "Insert Select",
  insertCheckbox: "Insert Checkbox",
  insertTextInput: "Insert Text Input",
  insertField: "Insert Text Field",
  insertButton: "Insert Button",
  snap: "Snap to shapes",
  preview: "Preview",
  frameSelection: "Frame selection",
  unframeSelection: "Unframe selection",
  duplicate: "Duplicate selection",
  delete: "Delete",
  undo: "Undo",
  redo: "Redo",
  reset: "Reset",
};

export function toolbarIcon(action: ToolbarAction): IconId {
  if (action === "preview") return "eye";
  if (action === "insertSelect") return "chevrons-up-down";
  if (action === "insertCheckbox") return "square-check";
  if (action === "insertTextInput") return "square-letter-i";
  if (action === "insertField") return "case-sensitive";
  if (action === "insertButton") return "square-mouse-pointer";
  return action === "icon"
    ? "icons"
    : action === "frameSelection"
      ? "frame"
      : action === "unframeSelection"
        ? "unframe"
        : action;
}

export function isEditorTool(action: ToolbarAction): action is EditorTool {
  return Object.hasOwn(TOOL_SHORTCUTS, action);
}

export function toolForKey(key: string): EditorTool | undefined {
  const shortcut = key.toUpperCase();
  return TOOLS.find((tool) => TOOL_SHORTCUTS[tool] === shortcut);
}

/** The displayed shortcut matches the editor's existing action bindings. */
export function toolbarTooltip(
  action: ToolbarAction,
  apple: boolean,
): { label: string; shortcut?: string } {
  if (isOrderingAction(action))
    return {
      label: LABELS[action],
      shortcut: layerOrderShortcut(action, apple),
    };
  const shortcuts: Partial<Record<ToolbarAction, string>> = {
    ...TOOL_SHORTCUTS,
    snap: apple ? "Hold ⌥ to bypass" : "Hold Alt to bypass",
    frameSelection: apple ? "⌥⌘G" : "Ctrl+Alt+G",
    unframeSelection: apple ? "⇧⌘G" : "Ctrl+Shift+G",
    duplicate: apple ? "⌘D" : "Ctrl+D",
    delete: apple ? "⌫" : "Delete",
    undo: apple ? "⌘Z" : "Ctrl+Z",
    redo: apple ? "⇧⌘Z" : "Ctrl+Shift+Z",
  };
  return { label: LABELS[action], shortcut: shortcuts[action] };
}

export function pickToolbarButton(
  layout: ToolbarLayout,
  point: Point,
): ToolbarButton | undefined {
  return pickActionToolbarButton(layout, point);
}
