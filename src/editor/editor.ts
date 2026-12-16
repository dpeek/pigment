import { IDENTITY, compose, invert, intersectRects } from "../core/geometry";
import type { Point, Rect } from "../core/geometry";
import { diffBoardScenes, type BoardOperation } from "../board/document.ts";
import { BOARD_IMAGE_TYPES } from "../board/image-assets.ts";
import type { Profile } from "../board/community.ts";
import type { createPublicTag } from "../board/submission.ts";
import {
  defaultSelectComponentProps,
  SELECT_COMPONENT_VERSION,
  validateSelectComponentProps,
  type SelectComponentProps,
} from "../select-component.ts";
import {
  CHECKBOX_COMPONENT_VERSION,
  CHECKBOX_HEIGHT,
  validateCheckboxComponentProps,
  type CheckboxComponentProps,
} from "../checkbox-component.ts";
import {
  TEXT_INPUT_COMPONENT_VERSION,
  validateTextInputComponentProps,
  type TextInputComponentProps,
} from "../text-input-component.ts";
import {
  BUTTON_COMPONENT_VERSION,
  validateButtonComponentProps,
  type ButtonComponentProps,
} from "../button-component.ts";
import {
  FIELD_COMPONENT_VERSION,
  fieldHeight,
  type FieldComponentProps,
} from "../field-component.ts";
import { rebaseBoardEdit } from "./board-edit.ts";
import {
  DEFAULT_CAMERA,
  panCamera,
  screenToWorld,
  zoomCameraAt,
} from "../core/camera";
import type { Camera } from "../core/camera";
import { IMAGE_CENTER, type RectFill } from "../core/paint";
import type { Motion } from "../core/motion";
import { createZoomMotion, nextZoomLevel } from "../core/zoom-motion.ts";
import { createPinchZoom } from "../ui/pinch-zoom";
import type { FrameClock } from "../core/frame-clock";
import type {
  ComponentNode,
  FrameLayout,
  FrameLayoutMode,
  Scene,
  SceneNode,
  StackMainSize,
  TextNode,
  TextSizing,
} from "../scene";
import {
  FRAME_LAYOUT_MODES,
  STACK_ALIGNMENTS,
  STACK_MAIN_SIZES,
  isBoxNode,
} from "../scene";
import { reflowScene, stackChildGeometry } from "../frame-layout";
import type { StackChildGeometry } from "../frame-layout";
import type { IconId } from "../icons";
import { isFontFamily, normalizeFontWeight, resolveFontFamily } from "../font";
import type { FontFamilyId } from "../font";
import { refreshTextBounds, sizeTextNode } from "../text-layout";
import { fontMetricsRevision, onFontMetricsChange } from "../text-metrics";
import { toolForKey } from "./toolbar-layout";
import type { EditorTool } from "./toolbar-layout";
import {
  getRectCorners,
  getRectEdgeCenters,
  pickCornerHandle,
  pickResizeEdge,
  pickNode,
  hitTestNode,
  resizeNode,
  resizeNodeEdge,
  rotateNode,
  translateNode,
} from "./geometry";
import type { Corner, Edge } from "./geometry";
import {
  createIconNode,
  createRectNode,
  createTextNode,
  duplicateNode,
  getDrawBounds,
  MIN_DRAW_SIZE,
} from "./creation";
import { createEditorView } from "./view";
import type { ZoomActions } from "./zoom-toolbar";
import { createResizeCursor } from "./resize-cursor";
import type { UiOverlay } from "../ui";
import {
  getNodeProperty,
  isFrameLayoutProperty,
  isNodePropertyLocked,
  isValidPropertyValue,
  setNodeProperty,
} from "./properties";
import type { NodeProperty, PropertyValue } from "./properties";
import {
  isPaintEnabled,
  isValidAppearanceChange,
  setAppearance,
  setBackgroundPaint,
} from "./appearance";
import type { AppearanceChange } from "./appearance";
import type { PaintPickerChange } from "../ui/color-picker";
import { getSelectionBounds, selectNodesInMarquee } from "./selection";
import { arrangeNodes } from "./arrangement";
import type { ArrangementAction } from "./arrangement";
import { getOrderingAvailability, moveNodes, orderNodes } from "./ordering";
import type { OrderingAction } from "./ordering";
import { snapTranslation } from "../core/snapping";
import type { SnapGuide } from "../core/snapping";
import { snapResize } from "./resize-snapping";
import { normalizeLayerName } from "./layer-name";
import {
  resolveScene,
  findNode,
  mapNodes,
  replaceWorldNodes,
  removeNodes,
  selectionRoots,
  siblingSelection,
  setChildren,
  canFrameSelection,
  frameSelection as wrapSelection,
  canUnframeSelection,
  unframeSelection as unwrapSelection,
  canMoveSceneNodes,
  moveSceneNodes,
} from "./scene-tree";

type Snapshot = {
  scene: Scene;
  selectedIds: string[];
  scopeId: string | null;
  fontRevision: number;
  appliedScene?: Scene;
};
type PanGesture = { pointerId: number; start: Point; original: Camera };
type MarqueeGesture = {
  pointerId: number;
  start: Point;
  current: Point;
  selectedIds: string[];
  additive: boolean;
  dragged: boolean;
};
type PropertyEdit = { id: number; before: Snapshot } & (
  | { kind: "geometry"; property: NodeProperty; original: SceneNode }
  | { kind: "appearance"; original: SceneNode; imageImport?: AbortController }
  | { kind: "background" }
);
type Gesture = {
  kind: "move" | "resize" | "rotate" | "draw";
  pointerId: number;
  start: Point;
  original: SceneNode;
  originals: SceneNode[];
  before: Snapshot;
  corner?: Corner;
  edge?: Edge;
  grabOffset: Point;
  snapping?: {
    bounds: Rect | undefined;
    targets: Rect[];
    point: Point;
    dragged: boolean;
    shift: boolean;
  };
};

export type Editor = {
  readonly scene: Scene;
  readonly camera: Camera;
  readonly overlay: UiOverlay;
  /** Apply the shared motion sample before painting the camera and selection UI. */
  updateMotion(): void;
  /** Update the local editor projection, including edits awaiting acknowledgement. */
  applyBoardScene(scene: Scene): void;
  setActive(active: boolean): void;
  insertSelect(): void;
  destroy(): void;
};

export type EditorOptions = {
  board?: {
    commit(ops: BoardOperation[]): void;
    creator?: Profile;
    publicTag?: ReturnType<typeof createPublicTag>;
  };
  preview?: {
    viewport: HTMLCanvasElement;
    toggle(): void;
    zoomControls():
      | (ZoomActions & { readonly camera: Camera; readonly minZoom: number })
      | undefined;
  };
  motion?: Motion;
  clock?: FrameClock;
  initialCamera?: Camera;
  initialCollapsedFrameIds?: readonly string[];
  /** Return an immutable asset ID that the document and its history can reuse. */
  importImage?(file: File, signal: AbortSignal): Promise<string>;
  /** Discard an upload that finished after its edit was superseded. */
  removeImage?(assetId: string): void;
};

function refreshNodeBounds(node: SceneNode): SceneNode {
  return node.type === "text" ? refreshTextBounds(node) : node;
}

/** The editor owns a mutable document; selection and gestures stay out of the scene. */
export function createEditor(
  canvas: HTMLCanvasElement,
  initialScene: Scene,
  options: EditorOptions = {},
): Editor {
  const initial = structuredClone(initialScene);
  initial.children = mapNodes(initial.children, (node) =>
    node.type === "text" ? sizeTextNode(node) : node,
  );
  let scene = reflowScene(structuredClone(initial));
  let laidOutScene = scene;
  let selectedIds: string[] = [];
  // A first touch may select a different layer before a second touch starts zooming.
  let selectionBeforeTouch = selectedIds;
  let tool: EditorTool = "select";
  let scopeId: string | null = null;
  let active = true;
  let gesture: Gesture | null = null;
  let propertyEdit: PropertyEdit | null = null;
  let textEdit: {
    id: string;
    before: Snapshot;
    originalText?: string;
    committedText?: string;
  } | null = null;
  const initialCamera: Camera = {
    ...(options.initialCamera ?? DEFAULT_CAMERA),
  };
  let camera: Camera = { ...initialCamera };
  const zoomMotion = createZoomMotion(options.motion);
  let zoomViewport: { width: number; height: number } | undefined;
  let pan: PanGesture | null = null;
  let marquee: MarqueeGesture | null = null;
  let spaceHeld = false;
  let altHeld = false;
  let snappingEnabled = true;
  let snapGuides: SnapGuide[] = [];
  // Hover and UI always use screen coordinates; document gestures use world coordinates.
  let hoverPoint: Point | null = null;
  const nextId = { rect: 1, text: 1, icon: 1, frame: 1, component: 1 };
  let nextPropertyEditId = 1;
  const undoStack: Snapshot[] = [];
  const redoStack: Snapshot[] = [];
  let pendingCommit: Snapshot | undefined;
  const events = new AbortController();
  const resizeCursor = createResizeCursor();
  const view = createEditorView(
    {
      select,
      selectLayers,
      renameLayer,
      setTool,
      insertSelect,
      insertCheckbox,
      insertTextInput,
      insertField,
      insertButton,
      toggleSnap,
      duplicate,
      deleteSelection,
      frameSelection,
      unframeSelection,
      arrange,
      order,
      reorder,
      moveLayers,
      undo,
      redo,
      reset,
      zoomIn,
      zoomOut,
      resetZoom,
      beginPropertyEdit,
      previewPropertyEdit,
      beginAppearanceEdit,
      previewAppearanceEdit,
      importFillImage:
        options.board && !options.importImage ? undefined : importFillImage,
      endPropertyEdit,
      imageFileTypes: options.board ? BOARD_IMAGE_TYPES : undefined,
      beginBackgroundEdit,
      previewBackgroundEdit,
      boardDetails: options.board?.publicTag && {
        creator: options.board.creator,
        publicTag: options.board.publicTag,
        change(field, value) {
          if (!active || (scene[field] ?? "") === value) return;
          endTextEdit(true);
          endPropertyEdit(true);
          record(snapshot());
          scene = { ...scene, [field]: value };
          if (!value) delete scene[field];
          publish();
        },
      },
      previewText,
      endTextEdit,
      setTextSizing,
      setFrameClipContent,
      setFontFamily,
      setIcon,
      setSelectProps: (id, props) =>
        setComponentProps(id, { component: "select", props }),
      setCheckboxProps: (id, props) =>
        setComponentProps(id, { component: "checkbox", props }),
      setTextInputProps: (id, props) =>
        setComponentProps(id, { component: "text-input", props }),
      setFieldProps: (id, props) =>
        setComponentProps(id, { component: "field", props }),
      setButtonProps: (id, props) =>
        setComponentProps(id, { component: "button", props }),
      setFrameLayoutMode,
      setFrameLayoutAlignment,
      setStackMainSize,
      setStackFill,
    },
    options,
  );
  const { surface } = view;

  function snapshot(): Snapshot {
    return {
      scene: structuredClone(scene),
      selectedIds: [...selectedIds],
      scopeId,
      fontRevision: fontMetricsRevision,
    };
  }

  function worldNode(id: string): SceneNode | undefined {
    return resolveScene(scene).find((entry) => entry.node.id === id)?.world;
  }

  function selectedNode(): SceneNode | undefined {
    const nodes = selectedNodes();
    return nodes.length === 1 ? nodes[0] : undefined;
  }

  function selectedNodes(): SceneNode[] {
    return selectionRoots(scene, selectedIds).map((entry) => entry.world);
  }

  function parentStack(
    parentId: string | null | undefined,
  ): FrameLayout | undefined {
    const parent = parentId ? findNode(scene, parentId) : undefined;
    return parent?.type === "frame" ? parent.layout : undefined;
  }

  function movableSelection(): SceneNode[] {
    return selectionRoots(scene, selectedIds)
      .filter(({ parentId }) => !parentStack(parentId))
      .map(({ world }) => world);
  }

  function stackGeometry(id: string): StackChildGeometry | undefined {
    const entry = resolveScene(scene).find(({ node }) => node.id === id);
    const stack = parentStack(entry?.parentId);
    return stack && entry ? stackChildGeometry(entry.node, stack) : undefined;
  }

  function syncScope(): void {
    const selected = selectionRoots(scene, selectedIds);
    if (!selected.length) {
      if (scopeId && findNode(scene, scopeId)?.type !== "frame") scopeId = null;
      return;
    }
    const parents = new Map(
      resolveScene(scene).map((entry) => [entry.node.id, entry.parentId]),
    );
    const chains = selected.map((entry) => {
      let parentId = entry.parentId;
      const chain: (string | null)[] = [parentId];
      while (parentId !== null) {
        parentId = parents.get(parentId) ?? null;
        chain.push(parentId);
      }
      return chain;
    });
    // Mixed selections use their closest shared editing scope, independently of
    // which layer was selected first. Empty selection retains an entered frame.
    scopeId =
      chains[0].find((parentId) =>
        chains.every((chain) => chain.includes(parentId)),
      ) ?? null;
  }

  function canvasEntries() {
    return resolveScene(scene).filter((entry) => entry.parentId === scopeId);
  }

  function pickCanvasNode(point: Point): SceneNode | undefined {
    const entries = canvasEntries();
    if (!entries[0]?.clipFrames.every((frame) => hitTestNode(frame, point)))
      return undefined;
    return pickNode(
      entries.map((entry) => entry.world),
      point,
    );
  }

  function activePointer(): number | undefined {
    return pan?.pointerId ?? gesture?.pointerId ?? marquee?.pointerId;
  }

  function updateCursor(): void {
    if (!active) {
      surface.style.cursor = "default";
      return;
    }
    if (pan || pinch.active) {
      surface.style.cursor = "grabbing";
      return;
    }
    if (marquee) {
      surface.style.cursor = "crosshair";
      return;
    }
    // Screen-space UI owns its cursor while the pointer is over its controls.
    if (!gesture && hoverPoint && view.hitUi(hoverPoint)) return;
    if (!gesture && spaceHeld) {
      surface.style.cursor = "grab";
      return;
    }
    if (tool !== "select") {
      surface.style.cursor = tool === "text" ? "text" : "crosshair";
      return;
    }
    const node = selectedNode();
    const worldHover = hoverPoint ? screenToWorld(camera, hoverPoint) : null;
    const stack = node && stackGeometry(node.id);
    const overEditableText = textEdit && hoverPoint && view.hitText(hoverPoint);
    const hasHandles =
      node &&
      !overEditableText &&
      !stack?.fillDimension &&
      !stack?.stretchDimension;
    const handle =
      hasHandles && worldHover
        ? pickCornerHandle(node, worldHover, camera.zoom)
        : undefined;
    const edge =
      !handle && hasHandles && worldHover
        ? pickResizeEdge(node, worldHover, camera.zoom)
        : undefined;
    if (gesture) {
      surface.style.cursor =
        gesture.kind === "rotate"
          ? "var(--rotation-cursor)"
          : gesture.kind === "resize"
            ? resizeCursor(
                node ?? gesture.original,
                gesture.edge ?? gesture.corner!,
              )
            : "grabbing";
    } else if (handle && node) {
      surface.style.cursor =
        handle.kind === "rotate"
          ? "var(--rotation-cursor)"
          : resizeCursor(node, handle.corner);
    } else if (edge && node) {
      surface.style.cursor = resizeCursor(node, edge);
    } else if (overEditableText) {
      surface.style.cursor = "text";
    } else {
      const hovered = worldHover && pickCanvasNode(worldHover);
      surface.style.cursor =
        hovered && !stackGeometry(hovered.id) ? "move" : "default";
    }
  }

  function publish(invalidate = true): void {
    if (scene !== laidOutScene) scene = laidOutScene = reflowScene(scene);
    // Some actions record before mutation, others after the final pointer sample.
    // At publication both forms have their final, arranged document.
    if (pendingCommit && options.board) {
      const before = pendingCommit;
      pendingCommit = undefined;
      before.appliedScene = scene;
      const ops = diffBoardScenes(before.scene, scene);
      if (ops.length) options.board.commit(ops);
    }
    if (scopeId && findNode(scene, scopeId)?.type !== "frame") scopeId = null;
    const siblings = siblingSelection(scene, selectedIds);
    const roots = selectionRoots(scene, selectedIds);
    view.update(
      scene,
      selectedIds,
      {
        active,
        canUndo: undoStack.length > 0,
        canRedo: redoStack.length > 0,
        hasSelection: selectedIds.length > 0,
        selectionCount: roots.length,
        arrangementLocked:
          roots.length > 1 &&
          roots.some(({ parentId }) => !!parentStack(parentId)),
        ordering: getOrderingAvailability(
          siblings?.nodes ?? [],
          siblings?.selected.map((entry) => entry.node.id) ?? [],
        ),
        canFrameSelection: canFrameSelection(scene, selectedIds),
        canUnframeSelection: canUnframeSelection(scene, selectedIds),
        tool,
        snapEnabled: snappingEnabled,
        snapBypassed: altHeld,
        gesture: pinch.active
          ? "pinch"
          : pan
            ? "pan"
            : marquee
              ? "marquee"
              : (gesture?.kind ?? null),
        marquee: marquee?.dragged
          ? getDrawBounds(marquee.start, marquee.current)
          : undefined,
        snapGuides,
        propertyEditId: propertyEdit?.id,
        editingTextId: textEdit?.id,
      },
      camera,
    );
    updateCursor();
    if (invalidate) options.clock?.invalidate();
  }

  function record(before: Snapshot): void {
    if (options.board) pendingCommit = before;
    undoStack.push(before);
    if (undoStack.length > 100) undoStack.shift();
    redoStack.length = 0;
  }

  function restoreDocument(state: Snapshot): void {
    scene = structuredClone(state.scene);
    if (state.fontRevision !== fontMetricsRevision)
      scene.children = mapNodes(scene.children, refreshNodeBounds);
    const ids = new Set(state.selectedIds);
    selectedIds = resolveScene(scene)
      .filter(({ node }) => ids.has(node.id))
      .map(({ node }) => node.id);
    scopeId =
      state.scopeId && findNode(scene, state.scopeId)?.type === "frame"
        ? state.scopeId
        : null;
  }

  function restore(state: Snapshot): void {
    restoreDocument(state);
    tool = "select";
    publish();
  }

  function replaceNode(node: SceneNode): void {
    scene = replaceWorldNodes(scene, [node]);
  }

  function replaceNodes(nodes: readonly SceneNode[]): void {
    scene = replaceWorldNodes(scene, nodes);
  }

  function sameFill(
    original: RectFill | undefined,
    current: RectFill | undefined,
  ): boolean {
    if (original?.type === "image" && current?.type === "image") {
      const start = original.position ?? IMAGE_CENTER;
      const end = current.position ?? IMAGE_CENTER;
      return (
        original.assetId === current.assetId &&
        (original.opacity ?? 1) === (current.opacity ?? 1) &&
        (original.fit ?? "cover") === (current.fit ?? "cover") &&
        start.x === end.x &&
        start.y === end.y
      );
    }
    return JSON.stringify(original) === JSON.stringify(current);
  }

  function nodeChanged(original: SceneNode, current: SceneNode): boolean {
    const a = original.transform ?? IDENTITY;
    const b = current.transform ?? IDENTITY;
    if (
      (["x", "y", "width", "height"] as const).some(
        (key) => Math.abs(original[key] - current[key]) > 1e-9,
      ) ||
      (["a", "b", "c", "d", "tx", "ty"] as const).some(
        (key) => Math.abs(a[key] - b[key]) > 1e-9,
      )
    )
      return true;
    if (original.type !== current.type) return true;
    if (original.type === "component" || current.type === "component") {
      return (
        original.type !== "component" ||
        current.type !== "component" ||
        JSON.stringify(original.props) !== JSON.stringify(current.props)
      );
    }
    if (
      !sameFill(original.fill, current.fill) ||
      (original.fillEnabled ?? true) !== (current.fillEnabled ?? true)
    )
      return true;
    if (original.type === "icon" || current.type === "icon") {
      return (
        original.type !== "icon" ||
        current.type !== "icon" ||
        original.iconId !== current.iconId
      );
    }
    if (original.type === "text" || current.type === "text") {
      return (
        original.type !== "text" ||
        current.type !== "text" ||
        original.text !== current.text ||
        original.fontSize !== current.fontSize ||
        original.lineHeight !== current.lineHeight ||
        original.fontFamily !== current.fontFamily ||
        original.fontWeight !== current.fontWeight ||
        (original.sizing ?? "auto-width") !== (current.sizing ?? "auto-width")
      );
    }
    return (
      (original.type === "frame" &&
        current.type === "frame" &&
        (!!original.clipContent !== !!current.clipContent ||
          JSON.stringify(original.layout) !==
            JSON.stringify(current.layout))) ||
      (isBoxNode(original) &&
        isBoxNode(current) &&
        !!original.layoutFill !== !!current.layoutFill) ||
      Math.abs((original.cornerRadius ?? 0) - (current.cornerRadius ?? 0)) >
        1e-9 ||
      JSON.stringify(original.stroke) !== JSON.stringify(current.stroke) ||
      JSON.stringify(original.dropShadow) !==
        JSON.stringify(current.dropShadow) ||
      JSON.stringify(original.fillAlternate) !==
        JSON.stringify(current.fillAlternate) ||
      JSON.stringify(original.strokeAlternate) !==
        JSON.stringify(current.strokeAlternate) ||
      (original.strokeEnabled ?? true) !== (current.strokeEnabled ?? true)
    );
  }

  function beginTextEdit(node: TextNode, beforePlacement?: Snapshot): void {
    stopZoom();
    textEdit = {
      id: node.id,
      before: beforePlacement ?? snapshot(),
      originalText: beforePlacement ? undefined : node.text,
    };
    selectedIds = [node.id];
    tool = "select";
    publish();
  }

  function previewText(text: string, composition?: string): void {
    const node = selectedNode();
    if (!textEdit || node?.type !== "text" || node.id !== textEdit.id) return;
    textEdit.committedText = composition === undefined ? undefined : text;
    const displayed = composition ?? text;
    if (node.text === displayed) return;
    replaceNode(sizeTextNode({ ...node, text: displayed }));
    publish();
  }

  function endTextEdit(commit: boolean): void {
    const session = textEdit;
    if (!session) return;
    textEdit = null;
    let node = selectedNode();
    if (
      commit &&
      session.committedText !== undefined &&
      node?.type === "text" &&
      node.id === session.id
    ) {
      node = sizeTextNode({ ...node, text: session.committedText });
      replaceNode(node);
    }
    const emptyPoint =
      node?.type === "text" &&
      !node.text.length &&
      (node.sizing ?? "auto-width") === "auto-width";
    if (
      !commit ||
      node?.type !== "text" ||
      (session.originalText === undefined && emptyPoint)
    ) {
      restoreDocument(session.before);
    } else if (node.text !== session.originalText) {
      if (emptyPoint) {
        scene = removeNodes(scene, [node.id]);
        selectedIds = [];
      }
      record(session.before);
    }
    publish();
  }

  function setTextSizing(sizing: TextSizing): void {
    if (!active || gesture || pan || marquee) return;
    endTextEdit(true);
    endPropertyEdit(true);
    const node = selectedNode();
    if (node?.type !== "text" || (node.sizing ?? "auto-width") === sizing)
      return;
    record(snapshot());
    replaceNode(sizeTextNode({ ...node, sizing }));
    publish();
  }

  function setFrameClipContent(enabled: boolean): void {
    if (!active || tool !== "select" || gesture || pan || marquee) return;
    endPropertyEdit(true);
    const node = selectedNode();
    if (node?.type !== "frame" || (node.clipContent ?? false) === enabled)
      return;
    record(snapshot());
    replaceNode({ ...node, clipContent: enabled });
    publish();
  }

  function setComponentProps(
    id: string,
    config:
      | { component: "select"; props: SelectComponentProps }
      | { component: "checkbox"; props: CheckboxComponentProps }
      | { component: "text-input"; props: TextInputComponentProps }
      | { component: "field"; props: FieldComponentProps }
      | { component: "button"; props: ButtonComponentProps },
  ): void {
    if (!active || tool !== "select" || gesture || pan || marquee)
      throw new Error("Finish the current edit first.");
    const node = selectedNode();
    if (
      node?.type !== "component" ||
      node.id !== id ||
      node.component !== config.component
    )
      throw new Error("The selected component changed.");
    if (config.component === "select")
      validateSelectComponentProps(config.props);
    else if (config.component === "checkbox")
      validateCheckboxComponentProps(config.props);
    else if (config.component === "text-input")
      validateTextInputComponentProps(config.props);
    else if (config.component === "field")
      validateTextInputComponentProps(config.props.control.props);
    else validateButtonComponentProps(config.props);
    if (JSON.stringify(node.props) === JSON.stringify(config.props)) return;
    endPropertyEdit(true);
    record(snapshot());
    replaceNode({
      ...node,
      ...config,
      height:
        config.component === "field" ? fieldHeight(config.props) : node.height,
    });
    publish();
  }

  function setFrameLayoutMode(mode: FrameLayoutMode): void {
    if (
      !active ||
      tool !== "select" ||
      gesture ||
      pan ||
      marquee ||
      !FRAME_LAYOUT_MODES.includes(mode)
    )
      return;
    endPropertyEdit(true);
    const node = selectedNode();
    if (node?.type !== "frame" || (node.layout?.direction ?? "free") === mode)
      return;
    record(snapshot());
    const next = { ...node };
    if (mode === "free") delete next.layout;
    else next.layout = { gap: 8, ...node.layout, direction: mode };
    replaceNode(next);
    publish();
  }

  function setFrameLayoutAlignment(
    align: NonNullable<FrameLayout["align"]>,
  ): void {
    if (
      !active ||
      tool !== "select" ||
      gesture ||
      pan ||
      marquee ||
      !STACK_ALIGNMENTS.includes(align)
    )
      return;
    endPropertyEdit(true);
    const node = selectedNode();
    if (
      node?.type !== "frame" ||
      !node.layout ||
      (node.layout.align ?? "start") === align
    )
      return;
    record(snapshot());
    replaceNode({ ...node, layout: { ...node.layout, align } });
    publish();
  }

  function setStackFill(enabled: boolean): void {
    if (!active || tool !== "select" || gesture || pan || marquee) return;
    endPropertyEdit(true);
    const node = selectedNode();
    if (
      !isBoxNode(node) ||
      !stackGeometry(node.id)?.canFill ||
      !!node.layoutFill === enabled
    )
      return;
    record(snapshot());
    const next = { ...node };
    if (enabled) next.layoutFill = true;
    else delete next.layoutFill;
    replaceNode(next);
    publish();
  }

  function setStackMainSize(size: StackMainSize): void {
    if (
      !active ||
      tool !== "select" ||
      gesture ||
      pan ||
      marquee ||
      !STACK_MAIN_SIZES.includes(size)
    )
      return;
    endPropertyEdit(true);
    const node = selectedNode();
    if (
      node?.type !== "frame" ||
      !node.layout ||
      (node.layout.mainSize ?? "fixed") === size
    )
      return;
    record(snapshot());
    replaceNode({ ...node, layout: { ...node.layout, mainSize: size } });
    publish();
  }

  function setFontFamily(family: FontFamilyId): void {
    if (
      !active ||
      tool !== "select" ||
      gesture ||
      pan ||
      marquee ||
      !isFontFamily(family)
    )
      return;
    endTextEdit(true);
    endPropertyEdit(true);
    const node = selectedNode();
    if (node?.type !== "text" || resolveFontFamily(node.fontFamily) === family)
      return;
    const fontWeight = normalizeFontWeight(
      family,
      getNodeProperty(node, "fontWeight"),
    );
    record(snapshot());
    replaceNode(sizeTextNode({ ...node, fontFamily: family, fontWeight }));
    publish();
  }

  function setIcon(iconId: IconId): void {
    if (!active || gesture || pan || marquee || tool !== "select") return;
    endPropertyEdit(true);
    const node = selectedNode();
    if (node?.type !== "icon" || node.iconId === iconId) return;
    record(snapshot());
    replaceNode({ ...node, iconId });
    publish();
  }

  function endGesture(commit: boolean, placed = false): void {
    const finished = gesture;
    if (!finished) return;
    // Clear first: a normal release also fires lostpointercapture.
    gesture = null;
    snapGuides = [];
    const current = worldNode(finished.original.id);
    if (finished.kind === "draw" && current?.type === "text") {
      if (commit && placed) {
        if (surface.hasPointerCapture(finished.pointerId))
          surface.releasePointerCapture(finished.pointerId);
        beginTextEdit(current, finished.before);
        return;
      }
      // An interrupted placement has no text session to finish it.
      commit = false;
    }
    let changed: boolean;
    if (finished.kind === "draw") {
      changed =
        current?.type === "icon"
          ? placed
          : !!current &&
            Math.min(current.width, current.height) * camera.zoom >=
              MIN_DRAW_SIZE;
    } else {
      changed = finished.originals.some((original) => {
        const node = worldNode(original.id);
        return node && nodeChanged(original, node);
      });
    }
    if (commit && changed) {
      record(finished.before);
      if (finished.kind === "draw") tool = "select";
    } else {
      restoreDocument(finished.before);
    }
    if (surface.hasPointerCapture(finished.pointerId))
      surface.releasePointerCapture(finished.pointerId);
    publish();
  }

  function endPan(commit: boolean): void {
    const finished = pan;
    if (!finished) return;
    pan = null;
    if (!commit) camera = finished.original;
    if (surface.hasPointerCapture(finished.pointerId))
      surface.releasePointerCapture(finished.pointerId);
    publish();
  }

  function endMarquee(commit: boolean): void {
    const finished = marquee;
    if (!finished) return;
    marquee = null;
    if (!commit) selectedIds = [...finished.selectedIds];
    if (surface.hasPointerCapture(finished.pointerId))
      surface.releasePointerCapture(finished.pointerId);
    publish();
  }

  function beginPropertyEdit(property: NodeProperty): boolean {
    if (!active) return false;
    endTextEdit(true);
    if (gesture || pan || marquee) return false;
    endPropertyEdit(true);
    const node = selectedNode();
    if (
      !node ||
      (property === "fontWeight" && node.type !== "text") ||
      (isFrameLayoutProperty(property) &&
        (node.type !== "frame" || !node.layout)) ||
      isNodePropertyLocked(node, property, stackGeometry(node.id))
    )
      return false;
    stopZoom();
    propertyEdit = {
      id: nextPropertyEditId++,
      kind: "geometry",
      property,
      original: structuredClone(node),
      before: snapshot(),
    };
    publish();
    return true;
  }

  function previewPropertyEdit(value: PropertyValue): void {
    if (!active || propertyEdit?.kind !== "geometry") return;
    const { original, property } = propertyEdit;
    if (
      !isValidPropertyValue(
        property,
        value,
        original.type === "text" ? original.fontFamily : undefined,
      )
    )
      return;
    // Every preview starts from the original geometry/paint to avoid cumulative drift.
    replaceNode(setNodeProperty(original, property, value));
    publish();
  }

  function beginAppearanceEdit(): number | null {
    if (!active) return null;
    endTextEdit(true);
    if (gesture || pan || marquee || !selectedNode()) return null;
    stopZoom();
    endPropertyEdit(true);
    const id = nextPropertyEditId++;
    propertyEdit = {
      id,
      kind: "appearance",
      original: structuredClone(selectedNode()!),
      before: snapshot(),
    };
    publish();
    return id;
  }

  function previewAppearanceEdit(change: AppearanceChange): void {
    if (!active) return;
    if (propertyEdit?.kind !== "appearance" || !isValidAppearanceChange(change))
      return;
    propertyEdit.imageImport?.abort();
    // Numeric drafts use the original values, e.g. to recover the opacity ratios
    // of a gradient after passing through zero. Compose successive picker edits.
    const numeric =
      change.kind === "opacity" ||
      change.kind === "strokeWidth" ||
      change.kind === "shadowDimension";
    const base = numeric
      ? propertyEdit.original
      : worldNode(propertyEdit.original.id);
    if (!base) return;
    replaceNode(setAppearance(base, change));
    publish();
  }

  async function importFillImage(
    file: File,
    sessionId: number,
    chooserSignal?: AbortSignal,
  ): Promise<boolean> {
    const edit = propertyEdit;
    const node = selectedNode();
    if (
      !active ||
      chooserSignal?.aborted ||
      edit?.kind !== "appearance" ||
      edit.id !== sessionId ||
      !isBoxNode(node) ||
      node.id !== edit.original.id ||
      !isPaintEnabled(node, "fill")
    )
      return false;
    edit.imageImport?.abort();
    const request = new AbortController();
    edit.imageImport = request;
    const signal = chooserSignal
      ? AbortSignal.any([request.signal, chooserSignal])
      : request.signal;
    try {
      if (!options.importImage) throw new Error("Image import is unavailable.");
      const assetId = await options.importImage(file, signal);
      const current = selectedNode();
      if (
        signal.aborted ||
        !isBoxNode(current) ||
        current.id !== node.id ||
        !isPaintEnabled(current, "fill")
      ) {
        options.removeImage?.(assetId);
        return false;
      }
      // Apply to the current appearance so any other previews in this transaction
      // are preserved. Commit before publishing UI that closes the picker.
      edit.imageImport = undefined;
      replaceNode(
        setAppearance(current, {
          kind: "imageSource",
          target: "fill",
          assetId,
        }),
      );
      endPropertyEdit(true);
      return true;
    } catch (error) {
      if (signal.aborted) return false;
      options.clock?.invalidate();
      throw error;
    } finally {
      if (edit.imageImport === request) edit.imageImport = undefined;
    }
  }

  function beginBackgroundEdit(): number | null {
    if (!active || gesture || pan || marquee || selectedIds.length) return null;
    stopZoom();
    endPropertyEdit(true);
    const id = nextPropertyEditId++;
    propertyEdit = { id, kind: "background", before: snapshot() };
    publish();
    return id;
  }

  function previewBackgroundEdit(change: PaintPickerChange): void {
    if (!active || propertyEdit?.kind !== "background") return;
    const next = setBackgroundPaint(scene, change, {
      width: canvas.clientWidth,
      height: canvas.clientHeight,
    });
    if (next === scene) return;
    scene = next;
    publish();
  }

  function endPropertyEdit(commit: boolean): void {
    const finished = propertyEdit;
    if (!finished) return;
    if (finished.kind === "appearance") finished.imageImport?.abort();
    propertyEdit = null;
    let changed: boolean;
    if (finished.kind === "background") {
      const before = finished.before.scene;
      changed =
        JSON.stringify(scene.background) !==
          JSON.stringify(before.background) ||
        JSON.stringify(scene.backgroundAlternate) !==
          JSON.stringify(before.backgroundAlternate);
    } else {
      const current = worldNode(finished.original.id);
      changed = !!current && nodeChanged(finished.original, current);
    }
    if (commit && changed) record(finished.before);
    else restoreDocument(finished.before);
    publish();
  }

  function prepareSelection(): boolean {
    if (!active) return false;
    endTextEdit(true);
    endPropertyEdit(true);
    endPan(false);
    endGesture(false);
    endMarquee(false);
    tool = "select";
    return true;
  }

  function select(id: string, toggle = false): void {
    if (!prepareSelection()) return;
    if (!findNode(scene, id)) selectedIds = [];
    else if (toggle)
      selectedIds = selectedIds.includes(id)
        ? selectedIds.filter((selected) => selected !== id)
        : [...selectedIds, id];
    else selectedIds = [id];
    syncScope();
    publish();
    surface.focus({ preventScroll: true });
  }

  /** The layer list resolves its anchor/range before applying selection atomically. */
  function selectLayers(ids: readonly string[]): void {
    if (!prepareSelection()) return;
    const liveIds = new Set(resolveScene(scene).map(({ node }) => node.id));
    selectedIds = [...new Set(ids)].filter((id) => liveIds.has(id));
    syncScope();
    publish();
    surface.focus({ preventScroll: true });
  }

  /** The panel owns its draft; only the final display name enters document history. */
  function renameLayer(id: string, value: string): boolean {
    if (
      !active ||
      view.isLayerDragging ||
      gesture ||
      pan ||
      marquee ||
      tool !== "select"
    )
      return false;
    if (!findNode(scene, id)) return false;
    endTextEdit(true);
    endPropertyEdit(true);
    const node = findNode(scene, id);
    if (!node) return false;
    const name = normalizeLayerName(value);
    if (node.name === name) return true;
    const renamed = { ...node };
    if (name === undefined) delete renamed.name;
    else renamed.name = name;
    record(snapshot());
    scene = {
      ...scene,
      children: mapNodes(scene.children, (child) =>
        child.id === id ? renamed : child,
      ),
    };
    publish();
    return true;
  }

  function setTool(next: EditorTool): void {
    if (!active) return;
    endTextEdit(true);
    endPropertyEdit(true);
    endPan(false);
    endGesture(false);
    endMarquee(false);
    tool = next;
    publish();
    surface.focus({ preventScroll: true });
  }

  function toggleSnap(): void {
    snappingEnabled = !snappingEnabled;
    publish();
  }

  function allocateId(type: SceneNode["type"]): string {
    let id: string;
    do {
      id = `${type === "rect" ? "rectangle" : type}-${nextId[type]++}`;
    } while (findNode(scene, id));
    return options.board ? `${id}-${crypto.randomUUID()}` : id;
  }

  function insertSelect(): void {
    insertComponent("select");
  }
  function insertCheckbox(): void {
    insertComponent("checkbox");
  }
  function insertTextInput(): void {
    insertComponent("text-input");
  }
  function insertField(): void {
    insertComponent("field");
  }
  function insertButton(): void {
    insertComponent("button");
  }

  function insertComponent(component: ComponentNode["component"]): void {
    if (!active || gesture || pan || marquee || view.isLayerDragging) return;
    endTextEdit(true);
    endPropertyEdit(true);
    const selected = selectedNode();
    const parent =
      selected?.type === "frame"
        ? selected
        : scopeId
          ? findNode(scene, scopeId)
          : undefined;
    const frame = parent?.type === "frame" ? parent : undefined;
    const center = frame
      ? { x: frame.width / 2, y: frame.height / 2 }
      : screenToWorld(camera, {
          x: surface.clientWidth / 2,
          y: surface.clientHeight / 2,
        });
    const textInputProps = { label: "Text input", placeholder: "Enter text" };
    const fieldProps: FieldComponentProps = {
      control: {
        component: "text-input",
        version: TEXT_INPUT_COMPONENT_VERSION,
        props: textInputProps,
      },
    };
    const width = 160,
      height =
        component === "field"
          ? fieldHeight(fieldProps)
          : component === "button"
            ? 36
            : component === "checkbox"
              ? CHECKBOX_HEIGHT
              : 32;
    const geometry = {
      type: "component" as const,
      id: allocateId("component"),
      x: 0,
      y: 0,
      width,
      height,
      transform: {
        ...IDENTITY,
        tx: center.x - width / 2,
        ty: center.y - height / 2,
      },
    };
    let node: ComponentNode;
    if (component === "select")
      node = {
        ...geometry,
        component,
        version: SELECT_COMPONENT_VERSION,
        props: defaultSelectComponentProps(),
      };
    else if (component === "checkbox")
      node = {
        ...geometry,
        component,
        version: CHECKBOX_COMPONENT_VERSION,
        props: { label: "Checkbox" },
      };
    else if (component === "button")
      node = {
        ...geometry,
        component,
        version: BUTTON_COMPONENT_VERSION,
        props: { label: "Button" },
      };
    else if (component === "field")
      node = {
        ...geometry,
        component,
        version: FIELD_COMPONENT_VERSION,
        props: fieldProps,
      };
    else
      node = {
        ...geometry,
        component,
        version: TEXT_INPUT_COMPONENT_VERSION,
        props: textInputProps,
      };
    record(snapshot());
    scopeId = frame?.id ?? null;
    scene = setChildren(scene, scopeId, [
      ...(frame?.children ?? scene.children),
      node,
    ]);
    selectedIds = [node.id];
    tool = "select";
    publish();
  }

  function duplicate(): void {
    if (!active || view.isLayerDragging) return;
    endTextEdit(true);
    if (gesture || pan || marquee) return;
    endPropertyEdit(true);
    const entries = selectionRoots(scene, selectedIds).flatMap((entry) => {
      const inverse = invert(entry.parentTransform);
      return inverse ? [{ entry, inverse }] : [];
    });
    if (!entries.length) return;
    record(snapshot());
    const copies: SceneNode[] = [];
    for (const { entry, inverse } of entries) {
      const copy = duplicateNode(entry.world, allocateId(entry.node.type));
      if (copy.type === "frame") {
        copy.children = mapNodes(copy.children, (child) => ({
          ...child,
          id: allocateId(child.type),
        }));
      }
      const local = {
        ...copy,
        transform: compose(inverse, copy.transform ?? IDENTITY),
      };
      const parent = entry.parentId ? findNode(scene, entry.parentId) : null;
      const siblings =
        parent?.type === "frame" ? parent.children : scene.children;
      scene = setChildren(scene, entry.parentId, [...siblings, local]);
      copies.push(copy);
    }
    selectedIds = copies.map((node) => node.id);
    syncScope();
    tool = "select";
    publish();
    surface.focus({ preventScroll: true });
  }

  function deleteSelection(): void {
    if (!active || view.isLayerDragging) return;
    endTextEdit(true);
    if (gesture || pan || marquee || !selectedIds.length) return;
    endPropertyEdit(true);
    record(snapshot());
    scene = removeNodes(scene, selectedIds);
    selectedIds = [];
    tool = "select";
    publish();
    surface.focus({ preventScroll: true });
  }

  function arrange(action: ArrangementAction): void {
    if (!active || view.isLayerDragging) return;
    endTextEdit(true);
    if (gesture || pan || marquee || tool !== "select") return;
    endPropertyEdit(true);
    const nodes = selectedNodes();
    if (movableSelection().length !== nodes.length) return;
    const arranged = arrangeNodes(nodes, action);
    if (!arranged.some((node, index) => nodeChanged(nodes[index], node)))
      return;
    record(snapshot());
    replaceNodes(arranged);
    publish();
    surface.focus({ preventScroll: true });
  }

  function frameSelection(): void {
    if (
      !active ||
      view.isLayerDragging ||
      gesture ||
      pan ||
      marquee ||
      tool !== "select"
    )
      return;
    endTextEdit(true);
    endPropertyEdit(true);
    if (!siblingSelection(scene, selectedIds)) return;
    const wrapped = wrapSelection(scene, selectedIds, allocateId("frame"));
    if (!wrapped) return;
    record(snapshot());
    scene = wrapped.scene;
    selectedIds = [wrapped.frame.id];
    syncScope();
    publish();
    surface.focus({ preventScroll: true });
  }

  function unframeSelection(): void {
    if (
      !active ||
      view.isLayerDragging ||
      gesture ||
      pan ||
      marquee ||
      tool !== "select"
    )
      return;
    if (!canUnframeSelection(scene, selectedIds)) return;
    endTextEdit(true);
    endPropertyEdit(true);
    const unwrapped = unwrapSelection(scene, selectedIds);
    if (!unwrapped) return;
    record(snapshot());
    scene = unwrapped.scene;
    selectedIds = unwrapped.selectedIds;
    syncScope();
    publish();
    surface.focus({ preventScroll: true });
  }

  function order(action: OrderingAction): void {
    if (!active || view.isLayerDragging) return;
    endTextEdit(true);
    if (gesture || pan || marquee || tool !== "select") return;
    endPropertyEdit(true);
    const siblings = siblingSelection(scene, selectedIds);
    if (!siblings) return;
    const children = orderNodes(
      siblings.nodes,
      siblings.selected.map((entry) => entry.node.id),
      action,
    );
    if (children.every((node, index) => node === siblings.nodes[index])) return;
    record(snapshot());
    scene = setChildren(scene, siblings.parentId, children);
    publish();
  }

  /** A layer drop addresses a boundary in its original back-to-front sibling array. */
  function reorder(ids: readonly string[], insertionIndex: number): void {
    if (
      !active ||
      view.isLayerDragging ||
      gesture ||
      pan ||
      marquee ||
      tool !== "select"
    )
      return;
    if (!Number.isInteger(insertionIndex) || insertionIndex < 0) return;
    endTextEdit(true);
    endPropertyEdit(true);
    const siblings = siblingSelection(scene, ids);
    if (!siblings || insertionIndex > siblings.nodes.length) return;
    const movingIds = siblings.selected.map((entry) => entry.node.id);
    const children = moveNodes(siblings.nodes, movingIds, insertionIndex);
    if (children.some((node, index) => node !== siblings.nodes[index])) {
      record(snapshot());
      scene = setChildren(scene, siblings.parentId, children);
    }
    selectedIds = [...new Set(ids)].filter((id) => movingIds.includes(id));
    syncScope();
    publish();
  }

  /** Drop selected subtrees at an original-array boundary in any valid parent. */
  function moveLayers(
    ids: readonly string[],
    parentId: string | null,
    insertionIndex: number,
  ): boolean {
    if (
      !active ||
      view.isLayerDragging ||
      gesture ||
      pan ||
      marquee ||
      tool !== "select"
    )
      return false;
    if (!canMoveSceneNodes(scene, ids, parentId, insertionIndex)) return false;
    endTextEdit(true);
    endPropertyEdit(true);
    if (!canMoveSceneNodes(scene, ids, parentId, insertionIndex)) return false;
    const movingIds = new Set(
      selectionRoots(scene, ids).map((entry) => entry.node.id),
    );
    const moved = moveSceneNodes(scene, ids, parentId, insertionIndex);
    if (moved !== scene) {
      record(snapshot());
      scene = moved;
    }
    selectedIds = [...new Set(ids)].filter((id) => movingIds.has(id));
    syncScope();
    publish();
    return true;
  }

  function undo(): void {
    if (!active) return;
    if (view.cancelLayerDrag()) return;
    endTextEdit(true);
    if (propertyEdit) {
      endPropertyEdit(false);
      return;
    }
    if (pan) {
      endPan(false);
      return;
    }
    if (marquee) {
      endMarquee(false);
      return;
    }
    if (gesture) {
      endGesture(false);
      return;
    }
    applyHistory(undoStack, redoStack);
  }

  function redo(): void {
    if (!active || view.isLayerDragging) return;
    endTextEdit(true);
    if (gesture || pan || marquee) return;
    endPropertyEdit(true);
    applyHistory(redoStack, undoStack);
  }

  function applyHistory(from: Snapshot[], to: Snapshot[]): void {
    while (from.length) {
      const entry = from.pop()!;
      const restored =
        options.board && entry.appliedScene
          ? rebaseBoardEdit(entry.appliedScene, entry.scene, scene)
          : entry.scene;
      if (
        !restored ||
        (options.board && !diffBoardScenes(scene, restored).length)
      )
        continue;
      const before = snapshot();
      if (options.board) pendingCommit = before;
      to.push(before);
      restore({ ...entry, scene: restored });
      return;
    }
    publish();
  }

  function applyBoardScene(incoming: Scene): void {
    if (!options.board) return;
    const next = reflowScene({
      ...incoming,
      children: mapNodes(incoming.children, refreshNodeBounds),
    });
    const draft = gesture?.before ?? textEdit?.before ?? propertyEdit?.before;
    const before = draft?.scene ?? scene;
    try {
      if (!diffBoardScenes(before, next).length) return;
    } catch {
      // A peer may have deleted and recreated an ID with a different layer type.
      // The full projection still applies. Old history cannot target that identity.
      undoStack.length = 0;
      redoStack.length = 0;
    }
    view.cancelLayerDrag();
    if (draft) {
      // Keep disjoint previews alive by advancing their baselines along with the
      // visible scene. Continuing a preview on a deleted or reparented layer,
      // or with an incompatible edit to the same property, would lose work.
      const ids = gesture
        ? gesture.originals.map((node) => node.id)
        : textEdit
          ? [textEdit.id]
          : propertyEdit && propertyEdit.kind !== "background"
            ? [propertyEdit.original.id]
            : [];
      if (scopeId) ids.push(scopeId);
      const original = new Map(
        resolveScene(before).map((entry) => [entry.node.id, entry]),
      );
      const updated = new Map(
        resolveScene(next).map((entry) => [entry.node.id, entry]),
      );
      const compatible = ids.every((id) => {
        const a = original.get(id);
        const b = updated.get(id);
        // The native input has its own text model. End the session when the
        // shared string changes so its next keystroke cannot restore stale text.
        if (
          textEdit?.id === id &&
          a?.node.type === "text" &&
          b?.node.type === "text" &&
          a.node.text !== b.node.text
        )
          return false;
        return a?.parentId === b?.parentId && a?.node.type === b?.node.type;
      });
      const merged = compatible
        ? rebaseBoardEdit(before, scene, next)
        : undefined;
      if (merged) {
        draft.scene = next;
        scene = merged;
        const updateOriginal = (node: SceneNode) =>
          updated.get(node.id)?.world ?? node;
        if (gesture) {
          gesture.original = updateOriginal(gesture.original);
          gesture.originals = gesture.originals.map(updateOriginal);
          const snap = gesture.snapping;
          if (snap)
            gesture.snapping = {
              ...gestureSnapping(gesture.originals, snap.point, snap.shift),
              dragged: snap.dragged,
            };
        }
        if (propertyEdit && propertyEdit.kind !== "background")
          propertyEdit.original = updateOriginal(propertyEdit.original);
        publish();
        return;
      }
      endTextEdit(false);
      endPropertyEdit(false);
      endGesture(false);
    }
    scene = next;
    selectedIds = selectedIds.filter((id) => !!findNode(scene, id));
    syncScope();
    publish();
  }

  function reset(): void {
    if (!active) return;
    stopZoom();
    endTextEdit(true);
    endPropertyEdit(true);
    endPan(false);
    endGesture(false);
    endMarquee(false);
    camera = { ...initialCamera };
    tool = "select";
    if (!options.board) {
      initial.children = mapNodes(initial.children, refreshNodeBounds);
      if (JSON.stringify(scene) !== JSON.stringify(initial)) {
        record(snapshot());
        scene = structuredClone(initial);
      }
    }
    selectedIds = [];
    scopeId = null;
    publish();
    surface.focus({ preventScroll: true });
  }

  function setZoom(zoom: number): void {
    if (
      !active ||
      pinch.active ||
      gesture ||
      pan ||
      marquee ||
      view.hasUiPointer ||
      view.isLayerDragging
    )
      return;
    endTextEdit(true);
    endPropertyEdit(true);
    if (zoom === zoomMotion.targetZoom(camera.zoom)) return;
    const anchor = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 };
    const next = zoomMotion.to(camera, anchor, zoom);
    zoomViewport = { width: canvas.clientWidth, height: canvas.clientHeight };
    if (next.zoom !== camera.zoom) {
      camera = next;
      publish();
    }
    updateMotion();
  }

  function zoomIn(): void {
    setZoom(nextZoomLevel(zoomMotion.targetZoom(camera.zoom), 1));
  }

  function zoomOut(): void {
    setZoom(nextZoomLevel(zoomMotion.targetZoom(camera.zoom), -1));
  }

  function resetZoom(): void {
    setZoom(DEFAULT_CAMERA.zoom);
  }

  /** Direct manipulation takes over from the last displayed camera, never its pending target. */
  function stopZoom(): void {
    zoomMotion.stop();
    zoomViewport = undefined;
  }

  function updateMotion(): void {
    if (!zoomViewport) return;
    if (
      !active ||
      gesture ||
      pan ||
      marquee ||
      propertyEdit ||
      textEdit ||
      view.isLayerDragging ||
      zoomViewport.width !== canvas.clientWidth ||
      zoomViewport.height !== canvas.clientHeight
    ) {
      stopZoom();
      return;
    }
    const next = zoomMotion.sample();
    if (!next) {
      zoomViewport = undefined;
      return;
    }
    if (next.zoom === camera.zoom) return;
    camera = next;
    // Motion owns frame scheduling, including the final frame that becomes idle.
    publish(false);
  }

  function screenPoint(event: MouseEvent): Point {
    const bounds = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - bounds.left) * canvas.clientWidth) / bounds.width,
      y: ((event.clientY - bounds.top) * canvas.clientHeight) / bounds.height,
    };
  }

  function gestureSnapping(
    nodes: readonly SceneNode[],
    point: Point,
    shift: boolean,
  ): NonNullable<Gesture["snapping"]> {
    const movingIds = new Set(nodes.map((node) => node.id));
    const viewport = {
      ...screenToWorld(camera, { x: 0, y: 0 }),
      width: canvas.clientWidth / camera.zoom,
      height: canvas.clientHeight / camera.zoom,
    };
    const targets = canvasEntries()
      .map((entry) => entry.world)
      .filter((node) => !movingIds.has(node.id))
      .flatMap((node) => {
        const bounds = getSelectionBounds([node]);
        return bounds && intersectRects(bounds, viewport) ? [bounds] : [];
      });
    return {
      bounds: getSelectionBounds(nodes),
      targets,
      point,
      dragged: false,
      shift,
    };
  }

  function applyMove(point: Point): void {
    if (gesture?.kind !== "move") return;
    const raw = { x: point.x - gesture.start.x, y: point.y - gesture.start.y };
    const snapping = gesture.snapping;
    snapGuides = [];
    let delta = raw;
    if (snapping) {
      snapping.point = point;
      // Selecting a shape must never pull it into a nearby alignment.
      snapping.dragged ||= Math.hypot(raw.x, raw.y) * camera.zoom >= 3;
      if (snapping.dragged && snapping.bounds && snappingEnabled && !altHeld) {
        const result = snapTranslation(
          snapping.bounds,
          raw,
          snapping.targets,
          camera.zoom,
        );
        delta = result.delta;
        snapGuides = result.guides;
      }
    }
    // Every sample starts from the gesture's originals, including modifier changes.
    replaceNodes(gesture.originals.map((node) => translateNode(node, delta)));
    publish();
  }

  function applyResize(point: Point, lockAspect: boolean): void {
    if (gesture?.kind !== "resize") return;
    const { original, edge, corner, snapping, grabOffset } = gesture;
    const resizePoint = {
      x: point.x + grabOffset.x,
      y: point.y + grabOffset.y,
    };
    const minimum = MIN_DRAW_SIZE / camera.zoom;
    let next = edge
      ? resizeNodeEdge(original, edge, resizePoint, minimum)
      : resizeNode(original, corner!, resizePoint, lockAspect, minimum);
    snapGuides = [];
    if (snapping) {
      snapping.point = point;
      snapping.shift = lockAspect;
      const start = edge
        ? getRectEdgeCenters(original)[edge]
        : getRectCorners(original)[corner!];
      const handle = edge
        ? getRectEdgeCenters(next)[edge]
        : getRectCorners(next)[corner!];
      // Tangential edge motion and handle clicks must not create a size change.
      snapping.dragged ||=
        Math.hypot(handle.x - start.x, handle.y - start.y) * camera.zoom >= 3;
      if (snapping.dragged && snappingEnabled && !altHeld) {
        const result = snapResize(
          original,
          edge ?? corner!,
          resizePoint,
          snapping.targets,
          camera.zoom,
          lockAspect,
          minimum,
        );
        next = result.node;
        snapGuides = result.guides;
      }
    }
    replaceNode(next);
    publish();
  }

  function handleAlt(event: KeyboardEvent): void {
    if (!active || event.key !== "Alt") return;
    const held = event.type === "keydown" || event.altKey;
    const snapping = gesture?.snapping;
    if (snapping && event.type === "keydown") event.preventDefault();
    if (altHeld === held) return;
    altHeld = held;
    if (snapping && gesture?.kind === "move") applyMove(snapping.point);
    else if (snapping && gesture?.kind === "resize")
      applyResize(snapping.point, snapping.shift);
    else publish();
  }

  function applyGesture(event: PointerEvent): void {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    hoverPoint = screenPoint(event);
    const point = screenToWorld(camera, hoverPoint);
    const { original, start, kind } = gesture;
    altHeld = Boolean(event.altKey);
    let next: SceneNode;
    if (kind === "draw") {
      if (original.type === "frame") return;
      const bounds = getDrawBounds(
        start,
        point,
        event.shiftKey || original.type === "icon",
      );
      if (original.type === "text") {
        const dragged =
          Math.hypot(point.x - start.x, point.y - start.y) * camera.zoom >= 3;
        next = dragged
          ? {
              ...original,
              ...bounds,
              sizing: "fixed",
              width: Math.max(1 / camera.zoom, bounds.width),
              height: Math.max(1 / camera.zoom, bounds.height),
            }
          : original;
      } else if (original.type === "icon" && bounds.width * camera.zoom < 3) {
        next = original;
      } else next = { ...original, ...bounds };
    } else if (kind === "move") {
      applyMove(point);
      return;
    } else if (kind === "resize") {
      applyResize(point, event.shiftKey);
      return;
    } else {
      next = rotateNode(original, start, point, event.shiftKey);
    }
    replaceNode(next);
    publish();
  }

  function applyMarquee(event: PointerEvent): void {
    if (!marquee || event.pointerId !== marquee.pointerId) return;
    hoverPoint = screenPoint(event);
    marquee.current = screenToWorld(camera, hoverPoint);
    marquee.dragged ||=
      Math.hypot(
        marquee.current.x - marquee.start.x,
        marquee.current.y - marquee.start.y,
      ) *
        camera.zoom >=
      3;
    if (marquee.dragged) {
      const entries = canvasEntries();
      const hits = selectNodesInMarquee(
        entries.map((entry) => entry.world),
        getDrawBounds(marquee.start, marquee.current),
        entries[0]?.clipFrames,
        camera.zoom,
      );
      const ids = new Set(
        marquee.additive ? [...marquee.selectedIds, ...hits] : hits,
      );
      selectedIds = resolveScene(scene)
        .filter(({ node }) => ids.has(node.id))
        .map(({ node }) => node.id);
    }
    publish();
  }

  function applyPan(event: PointerEvent): void {
    if (!pan || event.pointerId !== pan.pointerId) return;
    hoverPoint = screenPoint(event);
    camera = panCamera(pan.original, {
      x: hoverPoint.x - pan.start.x,
      y: hoverPoint.y - pan.start.y,
    });
    publish();
  }

  function finishPointer(event: PointerEvent): boolean {
    if (!active) return false;
    if (pan?.pointerId === event.pointerId) {
      applyPan(event);
      endPan(true);
    } else if (gesture?.pointerId === event.pointerId) {
      // A release can contain a newer position than the last pointermove.
      applyGesture(event);
      endGesture(true, true);
    } else if (marquee?.pointerId === event.pointerId) {
      applyMarquee(event);
      endMarquee(true);
    } else return false;
    view.handleUiPointer(event);
    updateCursor();
    return true;
  }

  const pinch = createPinchZoom(
    surface,
    {
      pointFromEvent: screenPoint,
      canStart(event, point, firstPointerId) {
        if (
          !active ||
          textEdit?.committedText !== undefined ||
          view.hasUiPointer ||
          view.isLayerDragging ||
          view.hitUi(point) ||
          view.hitText(point)
        )
          return false;
        if (
          event.target instanceof Element &&
          event.target.closest("input, textarea, button")
        )
          return false;
        const owner = activePointer();
        return owner === undefined || owner === firstPointerId;
      },
      begin() {
        stopZoom();
        endPan(true);
        endGesture(false);
        endMarquee(false);
        selectedIds = selectionBeforeTouch;
        hoverPoint = null;
        view.clearUiHover();
        publish();
        return camera;
      },
      update(next) {
        camera = next;
        publish();
      },
      end() {
        publish();
      },
    },
    events.signal,
  );

  surface.addEventListener(
    "pointerdown",
    (event) => {
      if (!active || pinch.active) return;
      if (!event.isPrimary || event.button !== 0) return;
      const pointerId = activePointer();
      if (pointerId !== undefined) {
        if (event.pointerId !== pointerId) return;
        // A fresh press also proves the previous release was missed. Finish its
        // preview before starting a separate edit at the new press position.
        endPan(true);
        endGesture(true);
        endMarquee(true);
      }
      hoverPoint = screenPoint(event);
      if (
        textEdit &&
        !view.hitUi(hoverPoint) &&
        view.selectText(event, hoverPoint)
      )
        return;
      endTextEdit(true);
      if (view.handleUiPointer(event)) return;
      stopZoom();
      endPropertyEdit(true);
      if (event.pointerType === "touch") selectionBeforeTouch = selectedIds;
      event.preventDefault();
      surface.focus({ preventScroll: true });
      if (spaceHeld) {
        pan = {
          pointerId: event.pointerId,
          start: hoverPoint,
          original: camera,
        };
        surface.setPointerCapture(event.pointerId);
        publish();
        return;
      }
      const point = screenToWorld(camera, hoverPoint);
      if (tool !== "select") {
        const parentWorld = scopeId ? worldNode(scopeId) : undefined;
        if (
          scopeId &&
          (!parentWorld || !invert(parentWorld.transform ?? IDENTITY))
        )
          return;
        const before = snapshot();
        const original =
          tool === "text"
            ? createTextNode(allocateId("text"), point)
            : tool === "icon"
              ? createIconNode(allocateId("icon"), point)
              : createRectNode(allocateId("rect"), getDrawBounds(point, point));
        const parent = scopeId ? findNode(scene, scopeId) : null;
        const siblings =
          parent?.type === "frame" ? parent.children : scene.children;
        scene = setChildren(scene, scopeId, [...siblings, original]);
        replaceNode(original);
        selectedIds = [original.id];
        gesture = {
          kind: "draw",
          pointerId: event.pointerId,
          start: point,
          original,
          originals: [original],
          before,
          grabOffset: { x: 0, y: 0 },
        };
        surface.setPointerCapture(event.pointerId);
        publish();
        return;
      }
      let node = selectedNode();
      // Existing transform handles keep Shift's resize/rotation constraints.
      const stack = node && stackGeometry(node.id);
      const handleNode =
        node && !stack?.fillDimension && !stack?.stretchDimension
          ? node
          : undefined;
      const handle = handleNode
        ? pickCornerHandle(handleNode, point, camera.zoom)
        : undefined;
      const edge =
        !handle && handleNode
          ? pickResizeEdge(handleNode, point, camera.zoom)
          : undefined;
      let kind: Gesture["kind"] = "move";
      let corner: Corner | undefined;
      let grabOffset = { x: 0, y: 0 };
      if (node && handle?.kind === "rotate") {
        kind = "rotate";
      } else if (node && handle?.kind === "resize") {
        kind = "resize";
        corner = handle.corner;
        const position = getRectCorners(node)[corner];
        grabOffset = { x: position.x - point.x, y: position.y - point.y };
      } else if (node && edge) {
        kind = "resize";
        const position = getRectEdgeCenters(node)[edge];
        grabOffset = { x: position.x - point.x, y: position.y - point.y };
      } else {
        node = pickCanvasNode(point);
        if (!node) {
          marquee = {
            pointerId: event.pointerId,
            start: point,
            current: point,
            selectedIds: [...selectedIds],
            additive: event.shiftKey,
            dragged: false,
          };
          if (!event.shiftKey) selectedIds = [];
          surface.setPointerCapture(event.pointerId);
          publish();
          return;
        }
        if (event.shiftKey) {
          if (selectedIds.includes(node.id)) {
            selectedIds = selectedIds.filter((id) => id !== node!.id);
            publish();
            return;
          }
          selectedIds = [...selectedIds, node.id];
        } else if (!selectedIds.includes(node.id)) selectedIds = [node.id];
      }
      if (node) {
        const originals = structuredClone(
          kind === "move" ? movableSelection() : [node],
        );
        if (!originals.length || (kind === "move" && stackGeometry(node.id))) {
          publish();
          return;
        }
        altHeld = Boolean(event.altKey);
        gesture = {
          kind,
          pointerId: event.pointerId,
          start: point,
          original: structuredClone(node),
          originals,
          before: snapshot(),
          corner,
          edge,
          grabOffset,
          snapping:
            kind === "move" || kind === "resize"
              ? gestureSnapping(originals, point, event.shiftKey)
              : undefined,
        };
        surface.setPointerCapture(event.pointerId);
      }
      publish();
    },
    { signal: events.signal },
  );

  surface.addEventListener(
    "dblclick",
    (event) => {
      if (
        !active ||
        pinch.active ||
        textEdit ||
        tool !== "select" ||
        spaceHeld ||
        activePointer() !== undefined ||
        event.button !== 0
      )
        return;
      const point = screenPoint(event);
      if (view.hitUi(point)) return;
      stopZoom();
      const worldPoint = screenToWorld(camera, point);
      const node = pickCanvasNode(worldPoint);
      if (node?.type === "frame") {
        event.preventDefault();
        scopeId = node.id;
        const child = pickCanvasNode(worldPoint);
        selectedIds = child ? [child.id] : [];
        publish();
        return;
      }
      if (node?.type === "text") {
        event.preventDefault();
        beginTextEdit(node);
      }
    },
    { signal: events.signal },
  );

  surface.addEventListener(
    "pointermove",
    (event) => {
      if (!active || pinch.active) return;
      const pointerId = activePointer();
      if (pointerId !== undefined) {
        if (event.pointerId !== pointerId) return;
        if ((event.buttons & 1) === 0) {
          // Recover a missed release without treating a later hover as drag input.
          hoverPoint = screenPoint(event);
          endPan(true);
          endGesture(true);
          endMarquee(true);
          view.handleUiPointer(event);
          updateCursor();
          return;
        }
      }
      if (pan) {
        applyPan(event);
        return;
      }
      if (marquee) {
        applyMarquee(event);
        return;
      }
      if (gesture) {
        applyGesture(event);
      } else {
        hoverPoint = screenPoint(event);
        if (view.handleUiPointer(event)) return;
        updateCursor();
      }
    },
    { signal: events.signal },
  );

  surface.addEventListener(
    "pointerleave",
    () => {
      if (!active) return;
      if (!gesture && !pan && !marquee) {
        hoverPoint = null;
        view.clearUiHover();
        updateCursor();
      }
    },
    { signal: events.signal },
  );

  surface.addEventListener(
    "pointerup",
    (event) => {
      if (!active || pinch.active) return;
      if (finishPointer(event) || gesture || pan || marquee) return;
      hoverPoint = screenPoint(event);
      if (view.handleUiPointer(event)) updateCursor();
    },
    { signal: events.signal },
  );
  // Releases outside the surface can still finish an edit if capture was interrupted.
  // Clearing the active gesture makes the later surface/implicit-release events harmless.
  window.addEventListener("pointerup", finishPointer, {
    signal: events.signal,
    capture: true,
  });
  surface.addEventListener(
    "pointercancel",
    (event) => {
      if (!active) return;
      if (pan?.pointerId === event.pointerId) endPan(false);
      else if (gesture?.pointerId === event.pointerId) endGesture(true);
      else if (marquee?.pointerId === event.pointerId) endMarquee(true);
      else if (!gesture) view.handleUiPointer(event);
    },
    { signal: events.signal },
  );
  surface.addEventListener(
    "lostpointercapture",
    (event) => {
      if (!active) return;
      if (pan?.pointerId === event.pointerId) endPan(false);
      // Capture/focus loss is an interruption, not a request to undo visible work.
      // These events need not carry a useful position, so retain the last applied sample.
      else if (gesture?.pointerId === event.pointerId) endGesture(true);
      else if (marquee?.pointerId === event.pointerId) endMarquee(true);
      else if (!gesture) view.handleUiPointer(event);
    },
    { signal: events.signal },
  );
  surface.addEventListener(
    "wheel",
    (event) => {
      if (!active) return;
      // Prevent page scrolling/zoom even when a captured edit freezes the camera.
      event.preventDefault();
      if (
        pinch.active ||
        gesture ||
        pan ||
        marquee ||
        view.handleUiWheel(event)
      )
        return;
      stopZoom();
      hoverPoint = screenPoint(event);
      const unitX =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? canvas.clientWidth
            : 1;
      const unitY =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? canvas.clientHeight
            : 1;
      const dx = event.deltaX * unitX;
      const dy = event.deltaY * unitY;
      if (event.ctrlKey || event.metaKey) {
        // Browser trackpad pinches arrive as Ctrl+wheel; keep their pointer anchor fixed.
        camera = zoomCameraAt(
          camera,
          hoverPoint,
          camera.zoom * Math.exp(-Math.max(-1000, Math.min(1000, dy)) * 0.002),
        );
      } else {
        camera = panCamera(
          camera,
          event.shiftKey && dx === 0 ? { x: -dy, y: 0 } : { x: -dx, y: -dy },
        );
      }
      publish();
    },
    { signal: events.signal, passive: false },
  );
  window.addEventListener(
    "blur",
    () => {
      if (!active) return;
      stopZoom();
      endTextEdit(true);
      spaceHeld = false;
      endPan(false);
      endGesture(true);
      endMarquee(true);
      if (altHeld) {
        altHeld = false;
        publish();
      } else updateCursor();
    },
    { signal: events.signal },
  );
  // Modifier state also applies while a focused control owns keyboard input.
  window.addEventListener("keydown", handleAlt, {
    signal: events.signal,
    capture: true,
  });
  window.addEventListener("keyup", handleAlt, {
    signal: events.signal,
    capture: true,
  });
  window.addEventListener(
    "keyup",
    (event) => {
      if (!active) return;
      if (
        event.key === "Shift" &&
        gesture?.kind === "resize" &&
        gesture.snapping
      ) {
        applyResize(gesture.snapping.point, false);
        return;
      }
      if (event.code !== "Space" && event.key !== " ") return;
      spaceHeld = false;
      updateCursor();
    },
    { signal: events.signal },
  );

  window.addEventListener(
    "keydown",
    (event) => {
      if (!active || pinch.active) return;
      if (event.isComposing || event.defaultPrevented) return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("#theme-panel,[data-theme-panel]")
      )
        return;
      const field =
        target instanceof Element
          ? target.closest<HTMLInputElement | HTMLTextAreaElement>(
              "input, textarea",
            )
          : null;
      if (
        (target instanceof HTMLElement && target.isContentEditable) ||
        (field && field.type !== "checkbox" && field.type !== "radio")
      )
        return;
      if (view.isLayerDragging) {
        // The list owns the pointer until drop or cancellation; document keys cannot
        // change the source stack underneath its insertion preview.
        const undoKey =
          (event.metaKey || event.ctrlKey) &&
          !event.altKey &&
          !event.shiftKey &&
          event.key.toLowerCase() === "z";
        if (event.key === "Escape" || undoKey) view.cancelLayerDrag();
        event.preventDefault();
        return;
      }
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        event.key.toLowerCase() === "z"
      ) {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return;
      }
      if (
        event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        event.key.toLowerCase() === "y"
      ) {
        event.preventDefault();
        redo();
        return;
      }
      // Undo/redo remain document edits; other keys belong to the focused control.
      if (
        field ||
        (target instanceof Element &&
          target.closest('select,[role="combobox"],[role="listbox"]'))
      )
        return;
      if ((event.metaKey || event.ctrlKey) && !event.altKey) {
        // Shift produces braces on common layouts; code retains the bracket key.
        const backward =
          event.key === "[" ||
          event.key === "{" ||
          event.code === "BracketLeft";
        const forward =
          event.key === "]" ||
          event.key === "}" ||
          event.code === "BracketRight";
        if (backward || forward) {
          event.preventDefault();
          if (!event.repeat)
            order(
              forward
                ? event.shiftKey
                  ? "bring-to-front"
                  : "bring-forward"
                : event.shiftKey
                  ? "send-to-back"
                  : "send-backward",
            );
          return;
        }
      }
      if (
        (event.metaKey || event.ctrlKey) &&
        event.altKey &&
        !event.shiftKey &&
        (event.key.toLowerCase() === "g" || event.code === "KeyG")
      ) {
        event.preventDefault();
        if (!event.repeat) frameSelection();
        return;
      }
      if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        !event.altKey &&
        (event.key.toLowerCase() === "g" || event.code === "KeyG")
      ) {
        event.preventDefault();
        if (!event.repeat) unframeSelection();
        return;
      }
      if (
        event.key === "Shift" &&
        gesture?.kind === "resize" &&
        gesture.snapping
      ) {
        event.preventDefault();
        applyResize(gesture.snapping.point, true);
        return;
      }
      if (
        (event.code === "Space" || event.key === " ") &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey
      ) {
        // Native buttons keep Space activation, including the visually hidden UI controls.
        if (
          target instanceof Element &&
          target.closest('button, [role="button"]')
        )
          return;
        event.preventDefault();
        spaceHeld = true;
        updateCursor();
        return;
      }
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        event.key.toLowerCase() === "d"
      ) {
        event.preventDefault();
        if (!event.repeat) duplicate();
        return;
      }
      if (event.key === "Escape" && !event.repeat) {
        event.preventDefault();
        if (propertyEdit) {
          endPropertyEdit(false);
          return;
        }
        if (pan) {
          endPan(false);
          return;
        }
        if (marquee) {
          endMarquee(false);
          return;
        }
        if (gesture) endGesture(false);
        else if (tool === "select") {
          selectedIds = scopeId ? [scopeId] : [];
          scopeId = scopeId
            ? (resolveScene(scene).find((entry) => entry.node.id === scopeId)
                ?.parentId ?? null)
            : null;
        }
        tool = "select";
        publish();
        return;
      }
      if (
        gesture ||
        pan ||
        marquee ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      )
        return;
      const nextTool = toolForKey(event.key);
      if (nextTool) {
        event.preventDefault();
        if (!event.repeat) setTool(nextTool);
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        deleteSelection();
        return;
      }
      if (tool !== "select" || propertyEdit) return;
      const node = selectedNode();
      if (event.key === "Enter" && !event.repeat && node?.type === "text") {
        if (
          target instanceof Element &&
          target.closest('button, [role="button"]')
        )
          return;
        event.preventDefault();
        beginTextEdit(node);
        return;
      }
      const nodes = movableSelection();
      if (!nodes.length) return;
      const steps: Record<string, Point> = {
        ArrowLeft: { x: -1, y: 0 },
        ArrowRight: { x: 1, y: 0 },
        ArrowUp: { x: 0, y: -1 },
        ArrowDown: { x: 0, y: 1 },
      };
      const delta = steps[event.key];
      if (!delta) return;
      event.preventDefault();
      const amount = event.shiftKey ? 10 : 1;
      record(snapshot());
      replaceNodes(
        nodes.map((node) =>
          translateNode(node, { x: delta.x * amount, y: delta.y * amount }),
        ),
      );
      publish();
    },
    { signal: events.signal },
  );

  // A downloaded face can change stored auto dimensions as well as the caret's
  // baseline in a fixed box. Keep the originals used by later edit samples in sync.
  onFontMetricsChange(() => {
    const children = mapNodes(scene.children, refreshNodeBounds);
    const resized = children !== scene.children;
    if (resized) scene = { ...scene, children };
    if (propertyEdit && propertyEdit.kind !== "background")
      propertyEdit.original = refreshNodeBounds(propertyEdit.original);
    if (gesture) {
      gesture.original = refreshNodeBounds(gesture.original);
      gesture.originals = gesture.originals.map(refreshNodeBounds);
      const snap = gesture.snapping;
      if (resized && snap) {
        gesture.snapping = {
          ...gestureSnapping(gesture.originals, snap.point, snap.shift),
          dragged: snap.dragged,
        };
      }
    }
    if (resized || textEdit) publish();
  }, events.signal);

  publish();
  return {
    get scene() {
      return scene;
    },
    get camera() {
      return camera;
    },
    get overlay() {
      return view.overlay;
    },
    updateMotion,
    applyBoardScene,
    insertSelect,
    setActive(next) {
      if (active === next) return;
      active = next;
      if (!active) {
        pinch.reset();
        stopZoom();
        // Switching screens retains the last visible preview and its one undo step.
        // Clear gesture owners before releasing capture or hiding their controls.
        endTextEdit(true);
        endPropertyEdit(true);
        endPan(true);
        endGesture(true);
        endMarquee(true);
        spaceHeld = false;
        altHeld = false;
        hoverPoint = null;
        snapGuides = [];
        view.clearUiHover();
      }
      publish();
    },
    destroy() {
      stopZoom();
      events.abort();
      endTextEdit(false);
      endPropertyEdit(false);
      endPan(false);
      endGesture(false);
      endMarquee(false);
      view.destroy();
    },
  };
}
