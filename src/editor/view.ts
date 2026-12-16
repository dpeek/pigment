import type { Profile, Submission } from "../board/community.ts";
import type { Point, Rect } from "../core/geometry";
import { compose, IDENTITY, translation } from "../core/geometry";
import { cameraTransform, worldToScreen } from "../core/camera";
import type { Camera } from "../core/camera";
import type { SnapGuide } from "../core/snapping";
import {
  frameHugDimension,
  type FrameLayout,
  type FrameLayoutMode,
  type Scene,
  type SceneNode,
  type StackMainSize,
  type TextSizing,
} from "../scene";
import { stackChildGeometry } from "../frame-layout";
import type { StackChildGeometry } from "../frame-layout";
import type { IconId } from "../icons";
import type { FontFamilyId } from "../font";
import { uiLayers } from "../ui";
import type { UiOverlay, UiRect } from "../ui";
import { lineRect, SNAP_COLOR } from "../ui/line";
import { themeColor } from "../theme";
import {
  getNodeMetrics,
  getRectCorners,
  getRectEdgeCenters,
  pickResizeEdge,
} from "./geometry";
import type { Corner, Edge } from "./geometry";
import { createToolbar } from "./toolbar";
import { createZoomToolbar } from "./zoom-toolbar";
import type { EditorOptions } from "./editor";
import type { EditorTool } from "./toolbar-layout";
import { createLayersPanel } from "./layers-panel";
import type { createPublicTag } from "../board/submission.ts";
import { createPropertiesInspector } from "./properties-inspector";
import { createSelectInspector } from "./select-inspector.ts";
import {
  createButtonInspector,
  createCheckboxInspector,
  createFieldInspector,
  createTextInputInspector,
} from "./component-fields-inspector.ts";
import type { NodeProperty, PropertyValue } from "./properties";
import { openTextInput } from "./text-input";
import { layoutOutlineText } from "../text-layout";
import type { AppearanceChange } from "./appearance";
import type { PaintPickerChange } from "../ui/color-picker";
import { getSelectionBounds } from "./selection";
import { createArrangementPanel } from "./arrangement-panel";
import type { ArrangementAction } from "./arrangement";
import type { OrderingAction } from "./ordering";
import { findNode, selectionRoots } from "./scene-tree";
import type { SelectComponentProps } from "../select-component.ts";
import type { CheckboxComponentProps } from "../checkbox-component.ts";
import type { TextInputComponentProps } from "../text-input-component.ts";
import type { ButtonComponentProps } from "../button-component.ts";
import type { FieldComponentProps } from "../field-component.ts";

export type EditorActions = {
  boardDetails?: {
    change(field: keyof Submission, value: string): void;
    creator?: Profile;
    publicTag: ReturnType<typeof createPublicTag>;
  };
  select(id: string, toggle?: boolean): void;
  selectLayers(ids: readonly string[]): void;
  renameLayer(id: string, name: string): boolean;
  setTool(tool: EditorTool): void;
  insertSelect(): void;
  insertCheckbox(): void;
  insertTextInput(): void;
  insertField(): void;
  insertButton(): void;
  toggleSnap(): void;
  duplicate(): void;
  frameSelection(): void;
  unframeSelection(): void;
  deleteSelection(): void;
  arrange(action: ArrangementAction): void;
  order(action: OrderingAction): void;
  reorder(ids: readonly string[], insertionIndex: number): void;
  moveLayers(
    ids: readonly string[],
    parentId: string | null,
    insertionIndex: number,
  ): boolean;
  undo(): void;
  redo(): void;
  reset(): void;
  zoomIn(): void;
  zoomOut(): void;
  resetZoom(): void;
  previewText(text: string, composition?: string): void;
  endTextEdit(commit: boolean): void;
  setTextSizing(sizing: TextSizing): void;
  setFrameClipContent(enabled: boolean): void;
  setFrameLayoutMode(mode: FrameLayoutMode): void;
  setStackMainSize(size: StackMainSize): void;
  setFrameLayoutAlignment(align: NonNullable<FrameLayout["align"]>): void;
  setStackFill(enabled: boolean): void;
  setFontFamily(family: FontFamilyId): void;
  setIcon(iconId: IconId): void;
  setSelectProps(id: string, props: SelectComponentProps): void;
  setCheckboxProps(id: string, props: CheckboxComponentProps): void;
  setTextInputProps(id: string, props: TextInputComponentProps): void;
  setFieldProps(id: string, props: FieldComponentProps): void;
  setButtonProps(id: string, props: ButtonComponentProps): void;
  beginPropertyEdit(property: NodeProperty): boolean;
  previewPropertyEdit(value: PropertyValue): void;
  endPropertyEdit(commit: boolean): void;
  beginAppearanceEdit(): number | null;
  previewAppearanceEdit(change: AppearanceChange): void;
  importFillImage?(
    file: File,
    sessionId: number,
    signal?: AbortSignal,
  ): Promise<boolean>;
  imageFileTypes?: readonly string[];
  beginBackgroundEdit(): number | null;
  previewBackgroundEdit(change: PaintPickerChange): void;
};

export type EditorViewState = {
  active?: boolean;
  canUndo: boolean;
  canRedo: boolean;
  hasSelection: boolean;
  selectionCount: number;
  arrangementLocked?: boolean;
  canFrameSelection?: boolean;
  canUnframeSelection?: boolean;
  ordering?: Partial<Record<OrderingAction, boolean>>;
  tool: EditorTool;
  snapEnabled: boolean;
  snapBypassed?: boolean;
  gesture:
    "move" | "resize" | "rotate" | "draw" | "pan" | "pinch" | "marquee" | null;
  marquee?: Rect;
  snapGuides?: readonly SnapGuide[];
  propertyEditId?: number;
  editingTextId?: string;
};

export type EditorView = {
  surface: HTMLElement;
  readonly overlay: UiOverlay;
  readonly hasUiPointer: boolean;
  readonly isLayerDragging: boolean;
  cancelLayerDrag(): boolean;
  hitUi(point: Point): boolean;
  hitText(point: Point): boolean;
  selectText(event: PointerEvent, point: Point): boolean;
  handleUiPointer(event: PointerEvent): boolean;
  handleUiWheel(event: WheelEvent): boolean;
  clearUiHover(): void;
  update(
    scene: Scene,
    selectedIds: readonly string[],
    state: EditorViewState,
    camera: Camera,
  ): void;
  destroy(): void;
};

const CORNERS: Corner[] = ["nw", "ne", "se", "sw"];
const EDGES: Edge[] = ["n", "e", "s", "w"];

function drawSelection(
  nodes: readonly SceneNode[],
  state: EditorViewState,
  camera: Camera,
  showHandles: boolean,
): UiRect[] {
  const rectangles: UiRect[] = [];
  const accent = themeColor("accent");
  const paint = { type: "solid", color: accent } as const;
  const screen = (point: Point) => worldToScreen(camera, point);

  for (const node of nodes) {
    const corners = getRectCorners(node);
    CORNERS.forEach((corner, i) => {
      const next = CORNERS[(i + 1) % CORNERS.length];
      if (
        corners[corner].x === corners[next].x &&
        corners[corner].y === corners[next].y
      )
        return;
      rectangles.push(
        lineRect(
          `selection-${node.id}-${corner}`,
          screen(corners[corner]),
          screen(corners[next]),
          accent,
        ),
      );
    });
  }

  function outline(id: string, bounds: Rect, marquee = false): void {
    const { x, y } = screen(bounds);
    rectangles.push({
      type: "rect",
      id,
      x: x - 0.5,
      y: y - 0.5,
      width: bounds.width * camera.zoom + 1,
      height: bounds.height * camera.zoom + 1,
      stroke: { width: 1, paint },
      fill: marquee
        ? { type: "solid", color: { ...accent, a: accent.a * 0.12 } }
        : undefined,
    });
  }

  const sharedBounds = nodes.length > 1 ? getSelectionBounds(nodes) : undefined;
  if (sharedBounds) outline("selection-bounds", sharedBounds);
  if (showHandles) {
    const [node] = nodes;
    const corners = getRectCorners(node);
    const edgeCenters = getRectEdgeCenters(node);
    const fill = { type: "solid", color: themeColor("text") } as const;
    function handle(name: Corner | Edge, center: Point): void {
      const { x, y } = screen(center);
      rectangles.push({
        type: "rect",
        id: `resize-handle-${name}`,
        x: x - 4.75,
        y: y - 4.75,
        width: 9.5,
        height: 9.5,
        fill,
        stroke: { width: 1.5, paint },
      });
    }
    if (node.type !== "component" && !frameHugDimension(node)) {
      for (const corner of CORNERS) handle(corner, corners[corner]);
    }
    for (const edge of EDGES) {
      // Small shapes give their corners priority over midpoint controls.
      if (pickResizeEdge(node, edgeCenters[edge], camera.zoom) === edge)
        handle(edge, edgeCenters[edge]);
    }
  }
  if (state.marquee) outline("selection-marquee", state.marquee, true);

  if (state.gesture === "move" || state.gesture === "resize") {
    const visibleAxes = new Set<"x" | "y">();
    for (const { axis, position, start, end } of state.snapGuides ?? []) {
      if (
        visibleAxes.has(axis) ||
        ![position, start, end].every(Number.isFinite)
      )
        continue;
      const from = screen(
        axis === "x" ? { x: position, y: start } : { x: start, y: position },
      );
      const to = screen(
        axis === "x" ? { x: position, y: end } : { x: end, y: position },
      );
      const id = `snap-guide-${axis}`;
      if (start !== end) rectangles.push(lineRect(id, from, to, SNAP_COLOR));
      for (const [index, { x, y }] of (start === end
        ? [from]
        : [from, to]
      ).entries()) {
        rectangles.push(
          lineRect(
            `${id}-${index}-h`,
            { x: x - 3, y },
            { x: x + 3, y },
            SNAP_COLOR,
          ),
          lineRect(
            `${id}-${index}-v`,
            { x, y: y - 3 },
            { x, y: y + 3 },
            SNAP_COLOR,
          ),
        );
      }
      visibleAxes.add(axis);
    }
  }
  return rectangles;
}

export function createEditorView(
  actions: EditorActions,
  options: EditorOptions = {},
): EditorView {
  const surface = document.querySelector<HTMLElement>("#editor-surface")!;
  let toolbarState: EditorViewState | undefined;
  let camera: Camera;
  let selectionNodes: readonly SceneNode[] = [];
  let showHandles = false;
  const toolbar = createToolbar(surface, actions, options);
  const preview = options.preview;
  const zoomActions = () => preview?.zoomControls() ?? actions;
  const zoomToolbar = createZoomToolbar(
    surface,
    {
      zoomIn: () => zoomActions().zoomIn(),
      zoomOut: () => zoomActions().zoomOut(),
      resetZoom: () => zoomActions().resetZoom(),
    },
    options.motion,
    preview
      ? {
          parent: document.body,
          viewport: preview.viewport,
          focusTarget: () =>
            preview.zoomControls() ? preview.viewport : surface,
        }
      : undefined,
  );
  function updateZoom(blocked: boolean): void {
    const playback = preview?.zoomControls();
    zoomToolbar.element.hidden = !active && !playback;
    if (playback)
      zoomToolbar.update(playback.camera.zoom, false, playback.minZoom);
    else zoomToolbar.update(camera.zoom, blocked);
  }
  const layers = createLayersPanel(
    surface,
    actions,
    options,
    (dragging) => {
      if (!toolbarState) return;
      toolbar.update(toolbarState, dragging);
      updateZoom(dragging || toolbarState.gesture !== null);
    },
    toolbar.layout,
  );
  const inspector = document.querySelector<HTMLElement>("#editor-properties")!;
  const selectInspector = createSelectInspector(
    surface,
    inspector,
    actions.setSelectProps,
    toolbar.layout,
    options.motion,
  );
  const checkboxInspector = createCheckboxInspector(
    surface,
    inspector,
    actions.setCheckboxProps,
    toolbar.layout,
    options.motion,
  );
  const textInputInspector = createTextInputInspector(
    surface,
    inspector,
    actions.setTextInputProps,
    toolbar.layout,
    options.motion,
  );
  const buttonInspector = createButtonInspector(
    surface,
    inspector,
    actions.setButtonProps,
    toolbar.layout,
    options.motion,
  );
  const fieldInspector = createFieldInspector(
    surface,
    inspector,
    actions.setFieldProps,
    toolbar.layout,
    options.motion,
  );
  const componentInspectors = [
    selectInspector,
    checkboxInspector,
    textInputInspector,
    buttonInspector,
    fieldInspector,
  ];
  const properties = createPropertiesInspector(
    surface,
    actions,
    options.motion,
    () => {
      const bounds = toolbar.layout();
      const top = componentInspectors.find(
        (panel) => panel.bottom !== undefined,
      )?.bottom;
      if (top === undefined) return bounds;
      const panel = bounds.panelViewport;
      const bottom = panel.y + panel.height;
      return {
        ...bounds,
        panelViewport: {
          ...panel,
          y: Math.min(top, bottom),
          height: Math.max(0, bottom - top),
        },
      };
    },
  );
  const arrangement = createArrangementPanel(
    surface,
    actions,
    options.motion,
    toolbar.layout,
  );
  const controls = [
    toolbar,
    zoomToolbar,
    ...componentInspectors,
    properties,
    arrangement,
    layers,
  ];
  // Floating controls visually cover the canvas, including its paint handles.
  const coversGradient = (point: Point) =>
    controls.some((control) => control !== properties && control.hit(point));
  const events = new AbortController();
  const nativeControls = [
    layers.trigger.closest("h2")!,
    properties.trigger.closest("h2")!,
    arrangement.trigger.closest("h2")!,
    ...componentInspectors.flatMap((panel) => [
      panel.trigger.closest("h2")!,
      panel.content,
    ]),
    document.getElementById("editor-toolbar")!,
    document.getElementById("editor-selection-toolbar")!,
    zoomToolbar.element,
  ];
  let pointerOwner:
    { control: (typeof controls)[number]; pointerId: number } | undefined;
  let propertyTarget: Scene | SceneNode | undefined;
  let propertyStack: StackChildGeometry | undefined;
  let textInput: ReturnType<typeof openTextInput> | undefined;
  let propertyDisabled = false;
  let propertyEditId: number | undefined;
  let active = true;
  function hasUiPointer(): boolean {
    return pointerOwner !== undefined || zoomToolbar.pointerId !== undefined;
  }
  function pointFromEvent(event: MouseEvent): Point {
    const bounds = surface.getBoundingClientRect();
    return {
      x: ((event.clientX - bounds.left) * surface.clientWidth) / bounds.width,
      y: ((event.clientY - bounds.top) * surface.clientHeight) / bounds.height,
    };
  }
  function updateProperties(): void {
    const component =
      active &&
      propertyTarget &&
      "type" in propertyTarget &&
      propertyTarget.type === "component"
        ? propertyTarget
        : undefined;
    selectInspector.update(
      component?.component === "select" ? component : undefined,
      propertyDisabled,
    );
    checkboxInspector.update(
      component?.component === "checkbox" ? component : undefined,
      propertyDisabled,
    );
    textInputInspector.update(
      component?.component === "text-input" ? component : undefined,
      propertyDisabled,
    );
    fieldInspector.update(
      component?.component === "field" ? component : undefined,
      propertyDisabled,
    );
    buttonInspector.update(
      component?.component === "button" ? component : undefined,
      propertyDisabled,
    );
    properties.update(
      active ? propertyTarget : undefined,
      propertyDisabled,
      propertyEditId,
      propertyStack,
    );
  }
  // Let the surface receive input wherever a GPU popup covers a native control.
  let previousClip = "";
  function updatePopupClip(): void {
    const popup = active
      ? (selectInspector.popupBounds ?? properties.popupBounds)
      : undefined;
    const clip = popup
      ? `path(evenodd, "M0 0 H${surface.clientWidth} V${surface.clientHeight} H0 Z M${popup.x} ${popup.y} h${popup.width} v${popup.height} h${-popup.width} Z")`
      : "";
    if (clip !== previousClip) {
      for (const control of nativeControls) control.style.clipPath = clip;
      previousClip = clip;
    }
  }
  for (const panel of [layers, properties, arrangement]) {
    panel.trigger.addEventListener(
      "wheel",
      (event) => {
        if (!pointerOwner && !event.ctrlKey && !event.metaKey)
          panel.handleWheel(event);
        event.preventDefault();
      },
      { passive: false, signal: events.signal },
    );
  }
  return {
    surface,
    get hasUiPointer() {
      return hasUiPointer();
    },
    get isLayerDragging() {
      return layers.isDragging;
    },
    cancelLayerDrag() {
      const canceled = layers.cancelDrag();
      if (canceled && pointerOwner?.control === layers)
        pointerOwner = undefined;
      return canceled;
    },
    get overlay() {
      if (!active) {
        updatePopupClip();
        if (!preview?.zoomControls())
          return { rectangles: [], labels: [], icons: [] };
        updateZoom(false);
        return {
          rectangles: [],
          labels: [],
          icons: [],
          layers: [
            ...uiLayers(toolbar.overlay),
            ...uiLayers(zoomToolbar.overlay),
          ],
        };
      }
      updateProperties();
      updatePopupClip();
      const gradient = properties.gradientOverlay;
      const selection = toolbarState
        ? drawSelection(
            selectionNodes,
            toolbarState,
            camera,
            showHandles && !gradient.length,
          )
        : [];
      const text = textInput?.decoration;
      return {
        rectangles: [],
        labels: [],
        icons: [],
        foreground: [
          ...(selection.length || gradient.length
            ? [
                {
                  rectangles: [...selection, ...gradient],
                  labels: [],
                  icons: [],
                },
              ]
            : []),
          ...(text ? [text] : []),
        ],
        layers: [
          ...uiLayers(layers.overlay),
          ...uiLayers(properties.overlay),
          ...componentInspectors.flatMap((panel) => uiLayers(panel.overlay)),
          ...uiLayers(arrangement.overlay),
          ...uiLayers(toolbar.overlay),
          ...uiLayers(zoomToolbar.overlay),
          ...properties.popupLayers,
          ...selectInspector.popupLayers,
        ],
      };
    },
    hitUi: (point) => active && controls.some((control) => control.hit(point)),
    hitText: (point) => textInput?.hit(point) ?? false,
    selectText: (event, point) => textInput?.select(event, point) ?? false,
    handleUiPointer(event) {
      const wasCaptured = pointerOwner !== undefined;
      // Keep a captured press with its original control when crossing other UI.
      if (pointerOwner) {
        if (event.pointerId !== pointerOwner.pointerId) return true;
        const owner = pointerOwner.control;
        if (
          ["pointerup", "pointercancel", "lostpointercapture"].includes(
            event.type,
          )
        )
          pointerOwner = undefined;
        owner.handlePointer(event);
        if (event.type !== "pointerup") return true;
        // A release over another panel should immediately adopt its hover/cursor.
      }
      const point = pointFromEvent(event);
      const popup = selectInspector.hitPopup(point)
        ? selectInspector
        : properties.hitPopup(point)
          ? properties
          : undefined;
      const ordered = popup
        ? [popup, ...controls.filter((control) => control !== popup)]
        : controls;
      for (const control of ordered) {
        if (!control.handlePointer(event)) continue;
        for (const other of controls) if (other !== control) other.clearHover();
        if (event.type === "pointerdown")
          pointerOwner = { control, pointerId: event.pointerId };
        return true;
      }
      return wasCaptured;
    },
    handleUiWheel(event) {
      const point = pointFromEvent(event);
      // A captured UI press never moves the document camera. Pinch/modified
      // wheel over controls also stays local rather than zooming the browser.
      const captured = hasUiPointer();
      if (!captured && selectInspector.hitPopup(point))
        return selectInspector.handleWheel(event);
      if (!captured && properties.hitPopup(point))
        return properties.handleWheel(event);
      if (
        captured ||
        toolbar.hit(point) ||
        zoomToolbar.hit(point) ||
        ((event.ctrlKey || event.metaKey) && layers.hit(point))
      ) {
        event.preventDefault();
        return true;
      }
      if (
        componentInspectors.some((panel) => panel.handleWheel(event)) ||
        properties.handleWheel(event) ||
        arrangement.handleWheel(event) ||
        layers.handleWheel(event)
      )
        return true;
      return false;
    },
    clearUiHover() {
      for (const control of controls) control.clearHover();
    },
    update(scene, selectedIds, state, nextCamera) {
      active = state.active !== false;
      if (!active) pointerOwner = undefined;
      const controlState = active
        ? state
        : {
            ...state,
            gesture: "pan" as const,
            hasSelection: false,
            selectionCount: 0,
          };
      toolbarState = preview?.zoomControls() ? state : controlState;
      camera = nextCamera;
      toolbar.update(toolbarState, layers.isDragging);
      updateZoom(controlState.gesture !== null || layers.isDragging);
      layers.update(scene, selectedIds, controlState);
      arrangement.update(controlState);
      const selectedEntries = selectionRoots(scene, selectedIds);
      const nodes = selectedEntries.map(({ world }) => world);
      selectionNodes = nodes;
      const node = nodes.length === 1 ? nodes[0] : undefined;
      surface.dataset.selectedId = node?.id ?? "";
      surface.dataset.selectedIds = JSON.stringify(
        nodes.map((candidate) => candidate.id),
      );
      surface.dataset.selectedCount = String(nodes.length);
      surface.dataset.gesture = state.gesture ?? "";
      surface.dataset.tool = state.tool;
      surface.dataset.cameraX = String(camera.x);
      surface.dataset.cameraY = String(camera.y);
      surface.dataset.zoom = String(camera.zoom);

      // Background endpoints use viewport pixels. Layer endpoints use the
      // untransformed top-left, even when the selection is inside a frame.
      properties.setGradientTransform(
        node
          ? compose(
              cameraTransform(camera),
              compose(node.transform ?? IDENTITY, translation(node.x, node.y)),
            )
          : IDENTITY,
        coversGradient,
        state.snapEnabled,
      );
      propertyTarget = nodes.length === 0 ? scene : node;
      const parentId = node ? selectedEntries[0].parentId : null;
      const parent = parentId ? findNode(scene, parentId) : undefined;
      propertyStack =
        parent?.type === "frame" && parent.layout
          ? stackChildGeometry(selectedEntries[0].node, parent.layout)
          : undefined;
      propertyDisabled =
        !active ||
        state.gesture !== null ||
        (nodes.length > 0 && state.tool !== "select");
      propertyEditId = state.propertyEditId;
      updateProperties();
      if (node?.type === "text" && node.id === state.editingTextId) {
        const clips = selectedEntries[0].clipFrames;
        const source = selectedEntries[0].node;
        const paragraph =
          source.type === "text"
            ? layoutOutlineText(source)?.paragraph
            : undefined;
        if (textInput) textInput.position(node, camera, clips, paragraph);
        else
          textInput = openTextInput(
            surface,
            node,
            camera,
            clips,
            actions.previewText,
            actions.endTextEdit,
            paragraph,
            options.clock?.invalidate,
          );
      } else if (textInput) {
        textInput.close();
        textInput = undefined;
      }
      showHandles =
        !!node &&
        !textInput &&
        state.tool === "select" &&
        state.gesture !== "marquee" &&
        !propertyStack?.fillDimension &&
        !propertyStack?.stretchDimension;
      if (!node) {
        delete surface.dataset.width;
        delete surface.dataset.height;
        delete surface.dataset.rotation;
        return;
      }

      const size = getNodeMetrics(node);
      surface.dataset.width = String(size.width);
      surface.dataset.height = String(size.height);
      surface.dataset.rotation = String(size.rotation);
    },
    destroy() {
      events.abort();
      textInput?.close();
      pointerOwner = undefined;
      toolbarState = undefined;
      layers.destroy();
      toolbar.destroy();
      zoomToolbar.destroy();
      properties.destroy();
      for (const panel of componentInspectors) panel.destroy();
      arrangement.destroy();
    },
  };
}
