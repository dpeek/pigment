import { inspectorLabelStyle } from "../ui/typography.ts";
import type { Point, Rect } from "../core/geometry";
import {
  DEFAULT_CAMERA,
  panCamera,
  zoomCameraAt,
  type Camera,
} from "../core/camera";
import { createZoomMotion, nextZoomLevel } from "../core/zoom-motion";
import type { PathHandleMode, VectorGraphic } from "../core/path";
import { vectorGraphicEditKey } from "../core/path";
import {
  pathEditorPoints,
  relatedPathPoints,
  samePathPoint,
  translatePathPoints,
} from "../core/path-edit";
import type { PathEditorPoint, PathPointRef } from "../core/path-edit";
import { deletePathAnchors } from "../core/path-delete";
import { hitPathSegment } from "../core/path-hit";
import { splitPathSegment } from "../core/path-segments";
import {
  editableHandleAnchors,
  movePathHandle,
  pathHandleMode,
  setPathHandleMode,
} from "../core/path-handles";
import { penGraphic } from "../core/path-pen";
import type { PenAnchor } from "../core/path-pen";
import { applyPathAppearance } from "../core/path-appearance";
import {
  iconCatalog,
  originalIconGraphic,
  updateIconGraphic,
} from "../icons/index.ts";
import type { IconId } from "../icons";
import type { RectNode, Scene } from "../scene";
import type { UiIcon, UiOverlay } from "../ui";
import { uiLayers } from "../ui";
import { UI_TEXT_COLOR } from "../ui/panel";
import { createActionToolbar } from "../ui/action-toolbar";
import { createPinchZoom } from "../ui/pinch-zoom";
import { createZoomToolbar } from "../editor/zoom-toolbar";
import { createAccordion } from "../ui/accordion.ts";
import { renderIconTile } from "../ui/icon-tile";
import { lineRect } from "../ui/line";
import { createIconPathAppearance } from "./icon-path-appearance";
import { renderIconPen } from "./icon-pen-overlay";
import {
  draggedIconPoint,
  iconPointToScreen,
  layoutIconEditor,
} from "./icon-editor-layout";
import type {
  IconEditorAction,
  IconEditorPanelLayout,
} from "./icon-editor-layout";
import { themeColor } from "../theme.ts";
import type { Motion } from "../core/motion.ts";

const BLUE = themeColor("accent");
const HANDLE = themeColor("accent");
const BACKGROUND = themeColor("canvas-background");
const BOARD = themeColor("field-background");
const HOVER = themeColor("hover");
const HISTORY_LIMIT = 100;
const ACTIONS = [
  "select",
  "pen",
  "handles-free",
  "handles-aligned",
  "handles-mirrored",
  "delete",
  "undo",
  "redo",
  "reset",
  "snap",
] as const;
const HANDLE_MODES: Partial<Record<IconEditorAction, PathHandleMode>> = {
  "handles-free": "free",
  "handles-aligned": "aligned",
  "handles-mirrored": "mirrored",
};
const LABELS: Record<IconEditorAction, string> = {
  select: "Select",
  pen: "Pen",
  "handles-free": "Free handles",
  "handles-aligned": "Aligned handles",
  "handles-mirrored": "Mirrored handles",
  delete: "Delete anchors",
  undo: "Undo",
  redo: "Redo",
  reset: "Reset icon",
  snap: "Snap to grid (Alt bypass)",
};

type HistoryEntry = { graphic: VectorGraphic; selected: PathPointRef[] };
type DocumentState = {
  undo: HistoryEntry[];
  redo: HistoryEntry[];
  selected: PathPointRef[];
};
type Gesture = {
  pointerId: number;
  start: Point;
  latest: Point;
  moved: boolean;
} & (
  | {
      kind: "points";
      refs: PathPointRef[];
      before: HistoryEntry;
      original: Point;
      scale: number;
    }
  | { kind: "marquee"; before: PathPointRef[]; additive: boolean }
);
type PenPress = {
  pointerId: number;
  start: Point;
  latest: Point;
  closing: boolean;
  moved: boolean;
};
type PanGesture = { pointerId: number; start: Point; original: Camera };

const contains = (bounds: Rect, point: Point) =>
  point.x >= bounds.x &&
  point.x <= bounds.x + bounds.width &&
  point.y >= bounds.y &&
  point.y <= bounds.y + bounds.height;
const panelContains = (
  { panel, popover }: IconEditorPanelLayout,
  point: Point,
) => contains(panel, point) || (!!popover && contains(popover, point));
const pointKey = (ref: PathPointRef) =>
  `${ref.shapeIndex}:${ref.commandIndex}:${ref.part}`;
const coordinate = (value: number) => Number(value.toFixed(2)).toString();
const marqueeBounds = (start: Point, end: Point): Rect => ({
  x: Math.min(start.x, end.x),
  y: Math.min(start.y, end.y),
  width: Math.abs(end.x - start.x),
  height: Math.abs(end.y - start.y),
});

/** A pannable path editor whose changes immediately feed the shared icon catalog. */
export function createIconEditor(
  surface: HTMLElement,
  onBack: () => void,
  motion?: Motion,
) {
  const events = new AbortController();
  const scene: Scene = {
    background: { type: "solid", color: BACKGROUND },
    children: [],
  };
  const documents = new Map<IconId, DocumentState>();
  let id: IconId = "select";
  let active = false;
  let camera: Camera = { ...DEFAULT_CAMERA };
  let pan: PanGesture | undefined;
  let spaceHeld = false;
  const zoomMotion = createZoomMotion(motion);
  let zoomViewport: { width: number; height: number } | undefined;
  let snap = true;
  let tool: "select" | "pen" = "select";
  let penAnchors: PenAnchor[] = [];
  let penHover: Point | undefined;
  let penClosing = false;
  let penPress: PenPress | undefined;
  let appearanceEdit:
    { before: HistoryEntry; shapeIndices: number[] } | undefined;
  let gesture: Gesture | undefined;
  let selectionBeforeTouch: PathPointRef[] = [];
  let hover: PathPointRef | undefined;
  let insertion: ReturnType<typeof hitPathSegment>;
  const buttons = new Map<IconEditorAction, HTMLButtonElement>();
  const toolbarSemantics = [
    "Icon editing modes",
    "Icon selection actions and history",
  ].map((label) => {
    const group = document.createElement("div");
    group.className = "visually-hidden";
    group.setAttribute("role", "toolbar");
    group.setAttribute("aria-label", label);
    surface.append(group);
    return group;
  });
  const previewAccordion = createAccordion(surface, {
    id: "icon-preview-trigger",
    label: "Preview",
    icon: "eye",
    initiallyExpanded: true,
    labelStyle: inspectorLabelStyle,
    viewportWidth: () => surface.clientWidth,
    surfaceId: "icon-preview-panel",
    shadow: "panel",
    motion,
    onChange() {
      appearance.finish(true);
      refreshPanels();
    },
  });
  const pointButtons = new Map<string, HTMLButtonElement>();
  const pointSemantics = document.createElement("div");
  pointSemantics.className = "visually-hidden";
  pointSemantics.setAttribute("role", "group");
  pointSemantics.setAttribute("aria-label", "Path points");
  surface.append(pointSemantics);

  function state(): DocumentState {
    let result = documents.get(id);
    if (!result) {
      result = { undo: [], redo: [], selected: [] };
      documents.set(id, result);
    }
    return result;
  }
  const graphic = () => iconCatalog[id].graphic;
  const snapshot = (): HistoryEntry => ({
    graphic: graphic(),
    selected: [...state().selected],
  });
  const currentLayout = () =>
    layoutIconEditor(
      surface.clientWidth,
      surface.clientHeight,
      graphic().viewBox,
      tool === "select" &&
        editableHandleAnchors(graphic(), state().selected).length > 0,
      {
        availability: Object.fromEntries(
          ACTIONS.map((action) => [action, actionAvailable(action)]),
        ),
        previewExpansion: previewAccordion.expansion,
        appearanceExpansion: appearance.expansion,
        showAppearance: selectedShapes().length > 0,
        camera,
      },
    );
  const apple =
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad|iPod/.test(navigator.platform);

  function visiblePoints(): PathEditorPoint[] {
    const anchors = pathEditorPoints(graphic()).filter(
      (point) => point.kind === "anchor",
    );
    const controls = new Map<string, PathEditorPoint>();
    for (const ref of state().selected) {
      for (const point of relatedPathPoints(graphic(), ref)) {
        if (point.kind === "control") controls.set(pointKey(point.ref), point);
      }
    }
    return [...anchors, ...controls.values()];
  }

  function isSelected(ref: PathPointRef): boolean {
    return state().selected.some((selected) => samePathPoint(ref, selected));
  }

  function selectPoint(point: PathEditorPoint, additive: boolean): void {
    if (point.kind === "control") {
      state().selected = [point.ref];
      return;
    }
    if (additive) {
      const anchors = state().selected.filter((ref) => ref.part === "to");
      state().selected = isSelected(point.ref)
        ? anchors.filter((ref) => !samePathPoint(ref, point.ref))
        : [...anchors, point.ref];
    } else if (!isSelected(point.ref)) state().selected = [point.ref];
  }

  function record(before: HistoryEntry): void {
    if (
      vectorGraphicEditKey(before.graphic) === vectorGraphicEditKey(graphic())
    )
      return;
    insertion = undefined;
    const current = state();
    current.undo.push(before);
    if (current.undo.length > HISTORY_LIMIT) current.undo.shift();
    current.redo = [];
  }

  function finishGesture(commit: boolean): void {
    const previous = gesture;
    if (!previous) return;
    gesture = undefined;
    if (previous.kind === "points") {
      if (commit) record(previous.before);
      else updateIconGraphic(id, previous.before.graphic);
    } else if (!commit) state().selected = previous.before;
    if (surface.hasPointerCapture(previous.pointerId))
      surface.releasePointerCapture(previous.pointerId);
    surface.style.cursor = hover ? "crosshair" : "default";
    refreshToolbar();
  }

  function enabled(action: IconEditorAction): boolean {
    if (action === "select" || action === "pen" || action === "snap")
      return true;
    if (penAnchors.length) return false;
    if (HANDLE_MODES[action])
      return editableHandleAnchors(graphic(), state().selected).length > 0;
    if (action === "delete")
      return pathEditorPoints(graphic()).some(
        (point) => point.kind === "anchor" && isSelected(point.ref),
      );
    return action === "undo"
      ? state().undo.length > 0
      : action === "redo"
        ? state().redo.length > 0
        : true;
  }

  function actionAvailable(action: IconEditorAction): boolean {
    return enabled(action) && (!HANDLE_MODES[action] || tool === "select");
  }

  function activate(action: IconEditorAction): void {
    if (pan || pinch.active) return;
    appearance.finish(true);
    finishGesture(true);
    if (!enabled(action)) return;
    insertion = undefined;
    if (action === "select") {
      finishPen(false);
      return;
    }
    if (action === "pen") {
      tool = "pen";
      state().selected = [];
      hover = undefined;
      refreshSemantics();
      return;
    }
    const mode = HANDLE_MODES[action];
    if (mode) {
      const before = snapshot();
      updateIconGraphic(
        id,
        setPathHandleMode(before.graphic, before.selected, mode),
      );
      record(before);
      refreshSemantics();
      return;
    }
    if (action === "snap") {
      snap = !snap;
      return;
    }
    if (action === "delete") {
      const before = snapshot();
      const next = deletePathAnchors(before.graphic, before.selected);
      if (next === before.graphic) return;
      updateIconGraphic(id, next);
      state().selected = [];
      hover = undefined;
      record(before);
      surface.style.cursor = "default";
      refreshSemantics();
      return;
    }
    if (action === "reset") {
      stopZoom();
      camera = { ...DEFAULT_CAMERA };
      publishCamera();
      const before = snapshot();
      updateIconGraphic(id, originalIconGraphic(id));
      state().selected = [];
      record(before);
      return;
    }
    const current = state();
    const from = action === "undo" ? current.undo : current.redo;
    const to = action === "undo" ? current.redo : current.undo;
    to.push(snapshot());
    const previous = from.pop()!;
    updateIconGraphic(id, previous.graphic);
    current.selected = previous.selected;
    hover = undefined;
    refreshSemantics();
  }

  for (const action of ACTIONS) {
    const button = document.createElement("button");
    button.id = `icon-editor-${action}`;
    button.type = "button";
    buttons.set(action, button);
    toolbarSemantics[
      action === "select" || action === "pen" || action === "snap" ? 0 : 1
    ].append(button);
  }

  const toolbar = createActionToolbar(surface, {
    semanticGroups: toolbarSemantics,
    id: "icon-editor-toolbar",
    buttons,
    layout: () => currentLayout().toolbar,
    motion,
    activate,
    defaultAction: "snap",
  });
  const zoomToolbar = createZoomToolbar(
    surface,
    {
      zoomIn: () =>
        setZoom(nextZoomLevel(zoomMotion.targetZoom(camera.zoom), 1)),
      zoomOut: () =>
        setZoom(nextZoomLevel(zoomMotion.targetZoom(camera.zoom), -1)),
      resetZoom: () => setZoom(1),
    },
    motion,
    {
      semanticPrefix: "icon-editor",
      id: "icon-zoom-toolbar",
      parent: surface,
      layout: () => currentLayout().zoomToolbar,
    },
  );
  const appearance = createIconPathAppearance(surface, {
    motion,
    onExpansionChange: () => refreshPanels(),
    begin() {
      if (
        !active ||
        pinch.active ||
        pan ||
        gesture ||
        penPress ||
        tool === "pen" ||
        appearanceEdit
      )
        return false;
      const shapeIndices = selectedShapes();
      if (!shapeIndices.length) return false;
      stopZoom();
      appearanceEdit = { before: snapshot(), shapeIndices };
      return true;
    },
    preview(change) {
      if (appearanceEdit)
        updateIconGraphic(
          id,
          applyPathAppearance(
            appearanceEdit.before.graphic,
            appearanceEdit.shapeIndices,
            change,
          ),
        );
    },
    end(commit) {
      const previous = appearanceEdit;
      appearanceEdit = undefined;
      if (!previous) return;
      if (commit) record(previous.before);
      else updateIconGraphic(id, previous.before.graphic);
      refreshToolbar();
      refreshPanels();
    },
  });

  function selectedShapes(): number[] {
    return [...new Set(state().selected.map((ref) => ref.shapeIndex))].filter(
      (index) => !!graphic().shapes[index],
    );
  }

  function refreshPanels(): void {
    const shapeIndices = selectedShapes();
    const current = currentLayout();
    const preview = current.previewPanel;
    previewAccordion.update(
      active ? preview.header : undefined,
      preview.header,
      current.viewport,
      preview.panel,
      preview.popover,
    );
    previewAccordion.content.setAttribute(
      "aria-label",
      `Live preview of ${id}`,
    );
    const properties = current.appearancePanel;
    appearance.update({
      graphic: graphic(),
      shapeIndices,
      bounds: properties.body,
      panel: properties.panel,
      header: properties.header,
      clip: properties.clip,
      popover: properties.popover,
      active,
      busy: pinch.active || !!pan || !!gesture || !!penPress || tool === "pen",
      identity: `${id}:${shapeIndices.join(",")}`,
    });
  }

  function refreshToolbar(): void {
    const modes = editableHandleAnchors(graphic(), state().selected).map(
      (ref) => pathHandleMode(graphic(), ref),
    );
    const busy =
      pinch.active ||
      !!pan ||
      !!gesture ||
      !!penPress ||
      !!appearanceEdit ||
      !active;
    toolbar.update(
      ACTIONS.map((action) => ({
        action,
        label: LABELS[action],
        icon: action,
        selected:
          action === "select" || action === "pen"
            ? tool === action
            : HANDLE_MODES[action]
              ? modes.length > 0 &&
                modes.every((mode) => mode === HANDLE_MODES[action])
              : action === "snap"
                ? snap
                : undefined,
        hidden: !actionAvailable(action),
        disabled: !active || !enabled(action),
        shortcut:
          action === "select"
            ? "V"
            : action === "pen"
              ? "P"
              : action === "delete"
                ? apple
                  ? "⌫"
                  : "Del"
                : action === "undo"
                  ? apple
                    ? "⌘Z"
                    : "Ctrl+Z"
                  : action === "redo"
                    ? apple
                      ? "⇧⌘Z"
                      : "Ctrl+Shift+Z"
                    : undefined,
      })),
      busy,
    );
    zoomToolbar.update(camera.zoom, busy);
  }

  function clearCanvasHover(): void {
    hover = undefined;
    insertion = undefined;
    penHover = undefined;
    penClosing = false;
  }

  function publishCamera(): void {
    surface.dataset.cameraX = String(camera.x);
    surface.dataset.cameraY = String(camera.y);
    surface.dataset.zoom = String(camera.zoom);
    surface.dataset.panning = String(!!pan);
    clearCanvasHover();
    refreshToolbar();
  }

  function stopZoom(): void {
    zoomMotion.stop();
    zoomViewport = undefined;
  }

  function setZoom(zoom: number): void {
    if (
      !active ||
      pinch.active ||
      pan ||
      gesture ||
      penPress ||
      appearanceEdit ||
      appearance.pointerId !== undefined ||
      toolbar.pointerId !== undefined ||
      zoomToolbar.pointerId !== undefined
    )
      return;
    appearance.finish(true);
    const { fitBounds } = currentLayout();
    zoomViewport = { width: surface.clientWidth, height: surface.clientHeight };
    camera = zoomMotion.to(
      camera,
      {
        x: fitBounds.x + fitBounds.width / 2,
        y: fitBounds.y + fitBounds.height / 2,
      },
      zoom,
    );
    publishCamera();
  }

  function updateMotion(): void {
    if (!zoomViewport) return;
    if (
      !active ||
      pan ||
      gesture ||
      penPress ||
      appearanceEdit ||
      (zoomViewport &&
        (zoomViewport.width !== surface.clientWidth ||
          zoomViewport.height !== surface.clientHeight))
    ) {
      stopZoom();
      return;
    }
    const next = zoomMotion.sample();
    if (!next) {
      zoomViewport = undefined;
      return;
    }
    if (
      next.x !== camera.x ||
      next.y !== camera.y ||
      next.zoom !== camera.zoom
    ) {
      camera = next;
      publishCamera();
    }
  }

  function finishPan(commit: boolean): void {
    const previous = pan;
    if (!previous) return;
    pan = undefined;
    if (!commit) camera = previous.original;
    if (surface.hasPointerCapture(previous.pointerId))
      surface.releasePointerCapture(previous.pointerId);
    surface.style.cursor = spaceHeld
      ? "grab"
      : tool === "pen"
        ? "crosshair"
        : "default";
    publishCamera();
  }

  function applyPan(event: PointerEvent): void {
    if (!pan || event.pointerId !== pan.pointerId) return;
    const point = pointFromEvent(event);
    camera = panCamera(pan.original, {
      x: point.x - pan.start.x,
      y: point.y - pan.start.y,
    });
    publishCamera();
  }

  /** Captured controls retain their pointer even when it crosses another panel. */
  function handleUiPointer(event: PointerEvent): boolean {
    if (toolbar.pointerId !== undefined) return toolbar.handlePointer(event);
    if (zoomToolbar.pointerId !== undefined)
      return zoomToolbar.handlePointer(event);
    if (appearance.pointerId !== undefined)
      return appearance.handlePointer(event);
    const controls = [appearance, zoomToolbar, toolbar];
    for (const control of controls) {
      if (control === zoomToolbar && event.type === "pointerdown")
        appearance.finish(true);
      if (!control.handlePointer(event)) continue;
      for (const other of controls) if (other !== control) other.clearHover();
      clearCanvasHover();
      return true;
    }
    const current = currentLayout(),
      point = pointFromEvent(event);
    if (
      panelContains(current.previewPanel, point) ||
      contains(current.navigation, point)
    ) {
      for (const control of controls) control.clearHover();
      clearCanvasHover();
      surface.style.cursor = "default";
      return true;
    }
    return false;
  }

  function refreshSemantics(): void {
    surface.dataset.zoom = String(camera.zoom);
    surface.dataset.cameraX = String(camera.x);
    surface.dataset.cameraY = String(camera.y);
    surface.dataset.panning = String(!!pan);
    refreshToolbar();
    refreshPanels();
    const points = tool === "select" ? visiblePoints() : [];
    const keys = new Set(points.map((point) => pointKey(point.ref)));
    for (const [key, button] of pointButtons) {
      if (!keys.has(key)) {
        button.remove();
        pointButtons.delete(key);
      }
    }
    for (const point of points) {
      const key = pointKey(point.ref);
      let button = pointButtons.get(key);
      if (!button) {
        button = document.createElement("button");
        button.type = "button";
        button.dataset.pathPoint = key;
        button.addEventListener(
          "focus",
          () => {
            hover = point.ref;
          },
          { signal: events.signal },
        );
        button.addEventListener(
          "blur",
          () => {
            if (samePathPoint(hover, point.ref)) hover = undefined;
          },
          { signal: events.signal },
        );
        button.addEventListener(
          "click",
          (event) => {
            selectPoint(point, event.shiftKey);
          },
          { signal: events.signal },
        );
        pointSemantics.append(button);
        pointButtons.set(key, button);
      }
      button.disabled = !active;
      button.setAttribute(
        "aria-label",
        `${point.kind === "anchor" ? "Anchor" : "Curve handle"} ${point.ref.commandIndex + 1}, path ${point.ref.shapeIndex + 1}, X ${coordinate(point.point.x)}, Y ${coordinate(point.point.y)}`,
      );
      button.setAttribute("aria-pressed", String(isSelected(point.ref)));
    }
  }

  function pointFromEvent(event: MouseEvent): Point {
    const bounds = surface.getBoundingClientRect();
    return {
      x: ((event.clientX - bounds.left) * surface.clientWidth) / bounds.width,
      y: ((event.clientY - bounds.top) * surface.clientHeight) / bounds.height,
    };
  }

  /** The canvas fills the window, with only the visible floating controls intercepting input. */
  function canvasContains(point: Point, current = currentLayout()): boolean {
    return (
      contains(current.body, point) &&
      !contains(current.navigation, point) &&
      !panelContains(current.previewPanel, point) &&
      !appearance.hit(point) &&
      !toolbar.hit(point) &&
      !zoomToolbar.hit(point)
    );
  }

  function pick(
    point: Point,
    preferAnchors = false,
  ): PathEditorPoint | undefined {
    const current = currentLayout();
    if (!canvasContains(point, current)) return undefined;
    let closest: PathEditorPoint | undefined;
    let distance = 9;
    // Controls win ties for individual edits; a selected group keeps its anchor
    // draggable when one of its handles has been collapsed onto that anchor.
    for (const candidate of visiblePoints()) {
      const position = iconPointToScreen(
        candidate.point,
        graphic().viewBox,
        current.artboard,
      );
      const next = Math.hypot(point.x - position.x, point.y - position.y);
      if (
        preferAnchors &&
        closest?.kind === "anchor" &&
        candidate.kind === "control"
      )
        continue;
      if (
        next === distance &&
        closest?.kind === "anchor" &&
        candidate.kind === "control" &&
        state().selected.length > 1 &&
        isSelected(closest.ref)
      )
        continue;
      if (next <= distance) {
        closest = candidate;
        distance = next;
      }
    }
    return closest;
  }

  function pickInsertion(point: Point): ReturnType<typeof hitPathSegment> {
    const current = currentLayout();
    if (!(current.scale > 0) || !canvasContains(point, current) || pick(point))
      return;
    const viewBox = graphic().viewBox;
    const local = {
      x: viewBox.x + (point.x - current.artboard.x) / current.scale,
      y: viewBox.y + (point.y - current.artboard.y) / current.scale,
    };
    const hit = hitPathSegment(graphic(), local, 7 / current.scale);
    return hit && hit.t > 0 && hit.t < 1 ? hit : undefined;
  }

  function preview(point: Point, alt: boolean): void {
    if (!gesture) return;
    gesture.latest = point;
    if (
      !gesture.moved &&
      Math.hypot(point.x - gesture.start.x, point.y - gesture.start.y) < 3
    )
      return;
    gesture.moved = true;
    if (gesture.kind === "points") {
      const next = draggedIconPoint(
        gesture.original,
        gesture.start,
        point,
        gesture.scale,
        snap && !alt,
      );
      updateIconGraphic(
        id,
        translateSelection(gesture.before.graphic, gesture.refs, {
          x: next.x - gesture.original.x,
          y: next.y - gesture.original.y,
        }),
      );
    } else {
      const current = currentLayout();
      const bounds = marqueeBounds(gesture.start, point);
      const selected = new Map<string, PathPointRef>();
      if (gesture.additive) {
        for (const ref of gesture.before)
          if (ref.part === "to") selected.set(pointKey(ref), ref);
      }
      for (const candidate of pathEditorPoints(graphic())) {
        if (candidate.kind !== "anchor") continue;
        const position = iconPointToScreen(
          candidate.point,
          graphic().viewBox,
          current.artboard,
        );
        if (canvasContains(position, current) && contains(bounds, position))
          selected.set(pointKey(candidate.ref), candidate.ref);
      }
      state().selected = [...selected.values()];
    }
  }

  function translateSelection(
    before: VectorGraphic,
    refs: readonly PathPointRef[],
    delta: Point,
  ): VectorGraphic {
    const ref = refs[0];
    if (refs.length === 1 && ref && ref.part !== "to") {
      const control = pathEditorPoints(before).find((point) =>
        samePathPoint(point.ref, ref),
      );
      if (!control) return before;
      return movePathHandle(before, ref, {
        x: control.point.x + delta.x,
        y: control.point.y + delta.y,
      });
    }
    return translatePathPoints(before, refs, delta);
  }

  function penPoint(point: Point, alt: boolean): Point {
    const current = currentLayout();
    const local = {
      x: graphic().viewBox.x + (point.x - current.artboard.x) / current.scale,
      y: graphic().viewBox.y + (point.y - current.artboard.y) / current.scale,
    };
    return snap && !alt
      ? { x: Math.round(local.x), y: Math.round(local.y) }
      : local;
  }

  function nearPenStart(point: Point): boolean {
    if (penAnchors.length < 2) return false;
    const first = iconPointToScreen(
      penAnchors[0]!.point,
      graphic().viewBox,
      currentLayout().artboard,
    );
    return Math.hypot(point.x - first.x, point.y - first.y) <= 9;
  }

  function cancelPen(): void {
    const previous = penPress;
    penPress = undefined;
    penAnchors = [];
    penHover = undefined;
    penClosing = false;
    tool = "select";
    if (previous && surface.hasPointerCapture(previous.pointerId))
      surface.releasePointerCapture(previous.pointerId);
    surface.style.cursor = "default";
    refreshSemantics();
  }

  function finishPen(closed: boolean): void {
    if (penPress) return;
    const anchors = penAnchors;
    const before = snapshot();
    cancelPen();
    if (
      anchors.length < 2 ||
      !anchors.some(
        (anchor) =>
          anchor.point.x !== anchors[0]!.point.x ||
          anchor.point.y !== anchors[0]!.point.y,
      )
    )
      return;
    const shape = penGraphic(before.graphic.viewBox, anchors, closed)
      .shapes[0]!;
    if (!shape.path.length) return;
    const shapeIndex = before.graphic.shapes.length;
    const next = {
      ...before.graphic,
      shapes: [...before.graphic.shapes, shape],
    };
    updateIconGraphic(id, next);
    state().selected = pathEditorPoints(next)
      .filter(
        (point) =>
          point.kind === "anchor" && point.ref.shapeIndex === shapeIndex,
      )
      .map((point) => point.ref);
    record(before);
    refreshSemantics();
  }

  function previewPen(point: Point, alt: boolean): void {
    if (!penPress) return;
    penPress.latest = point;
    if (penPress.closing) {
      penClosing = nearPenStart(point);
      return;
    }
    if (
      !penPress.moved &&
      Math.hypot(point.x - penPress.start.x, point.y - penPress.start.y) < 3
    )
      return;
    penPress.moved = true;
    const last = penAnchors.at(-1)!;
    last.outgoing = draggedIconPoint(
      last.point,
      penPress.start,
      point,
      currentLayout().scale,
      snap && !alt,
    );
  }

  function finishPenPress(commit: boolean): void {
    const previous = penPress;
    if (!previous) return;
    penPress = undefined;
    if (!commit && !previous.closing) penAnchors.pop();
    penHover = undefined;
    if (surface.hasPointerCapture(previous.pointerId))
      surface.releasePointerCapture(previous.pointerId);
    if (commit && previous.closing && nearPenStart(previous.latest))
      finishPen(true);
    else {
      penClosing = false;
      refreshSemantics();
    }
  }

  const pinch = createPinchZoom(
    surface,
    {
      pointFromEvent,
      canStart(event, point, firstPointerId) {
        const owner =
          pan?.pointerId ?? gesture?.pointerId ?? penPress?.pointerId;
        if (
          !active ||
          event.target !== surface ||
          (owner !== undefined && owner !== firstPointerId) ||
          appearanceEdit ||
          appearance.pointerId !== undefined ||
          toolbar.pointerId !== undefined ||
          zoomToolbar.pointerId !== undefined
        )
          return false;
        const current = currentLayout();
        return current.scale > 0 && canvasContains(point, current);
      },
      begin() {
        stopZoom();
        finishPan(true);
        finishPenPress(false);
        finishGesture(false);
        state().selected = selectionBeforeTouch;
        clearCanvasHover();
        refreshSemantics();
        return camera;
      },
      update(next) {
        camera = next;
        publishCamera();
      },
      end: refreshSemantics,
    },
    events.signal,
  );

  surface.addEventListener(
    "pointerdown",
    (event) => {
      if (
        !active ||
        pinch.active ||
        pan ||
        gesture ||
        penPress ||
        !event.isPrimary ||
        event.button !== 0 ||
        (event.target as Element).closest("button")
      )
        return;
      insertion = undefined;
      if (handleUiPointer(event)) return;
      const point = pointFromEvent(event);
      const current = currentLayout();
      if (!canvasContains(point, current) || !(current.scale > 0)) return;
      // The second finger can turn this press into navigation after selection has changed.
      if (event.pointerType === "touch")
        selectionBeforeTouch = state().selected;
      stopZoom();
      event.preventDefault();
      surface.focus({ preventScroll: true });
      if (spaceHeld) {
        pan = { pointerId: event.pointerId, start: point, original: camera };
        surface.setPointerCapture(event.pointerId);
        surface.style.cursor = "grabbing";
        publishCamera();
        return;
      }
      if (tool === "pen") {
        const closing = nearPenStart(point);
        const anchor = penPoint(point, event.altKey);
        const last = penAnchors.at(-1);
        if (
          !closing &&
          last &&
          anchor.x === last.point.x &&
          anchor.y === last.point.y
        )
          return;
        if (!closing) penAnchors.push({ point: anchor });
        penPress = {
          pointerId: event.pointerId,
          start: point,
          latest: point,
          closing,
          moved: false,
        };
        penHover = undefined;
        surface.setPointerCapture(event.pointerId);
        surface.style.cursor = "crosshair";
        refreshSemantics();
        return;
      }
      const target = pick(point, event.shiftKey);
      if (target) {
        selectPoint(target, event.shiftKey);
        if (!isSelected(target.ref)) return;
        gesture = {
          kind: "points",
          pointerId: event.pointerId,
          refs: [...state().selected],
          before: snapshot(),
          original: target.point,
          start: point,
          latest: point,
          scale: currentLayout().scale,
          moved: false,
        };
      } else {
        gesture = {
          kind: "marquee",
          pointerId: event.pointerId,
          before: [...state().selected],
          additive: event.shiftKey,
          start: point,
          latest: point,
          moved: false,
        };
        if (!event.shiftKey) state().selected = [];
      }
      refreshToolbar();
      surface.setPointerCapture(event.pointerId);
      surface.style.cursor = "crosshair";
    },
    { signal: events.signal },
  );
  surface.addEventListener(
    "pointermove",
    (event) => {
      if (!active || pinch.active) return;
      if (pan) {
        if (event.pointerId === pan.pointerId) {
          applyPan(event);
          if ((event.buttons & 1) === 0) finishPan(true);
        }
        return;
      }
      const point = pointFromEvent(event);
      if (penPress) {
        if (event.pointerId === penPress.pointerId)
          previewPen(point, event.altKey);
        return;
      }
      if (gesture) {
        if (event.pointerId === gesture.pointerId) preview(point, event.altKey);
        return;
      }
      if (handleUiPointer(event)) return;
      if (spaceHeld) {
        clearCanvasHover();
        surface.style.cursor = "grab";
        return;
      }
      if (tool === "pen") {
        const current = currentLayout();
        penHover =
          canvasContains(point, current) && current.scale > 0
            ? penPoint(point, event.altKey)
            : undefined;
        penClosing = !!penHover && nearPenStart(point);
        surface.style.cursor = penHover ? "crosshair" : "default";
        return;
      }
      hover = pick(point, event.shiftKey)?.ref;
      insertion = hover ? undefined : pickInsertion(point);
      surface.style.cursor = hover
        ? "crosshair"
        : insertion
          ? "copy"
          : "default";
    },
    { signal: events.signal },
  );
  surface.addEventListener(
    "dblclick",
    (event) => {
      if (
        !active ||
        pinch.active ||
        pan ||
        spaceHeld ||
        tool === "pen" ||
        gesture ||
        event.button !== 0 ||
        (event.target as Element).closest("button")
      )
        return;
      const hit = pickInsertion(pointFromEvent(event));
      if (!hit) return;
      stopZoom();
      const before = snapshot();
      const result = splitPathSegment(before.graphic, hit.ref, hit.t);
      if (!result) return;
      event.preventDefault();
      surface.focus({ preventScroll: true });
      updateIconGraphic(id, result.graphic);
      state().selected = [result.inserted];
      hover = result.inserted;
      record(before);
      surface.style.cursor = "crosshair";
      refreshSemantics();
    },
    { signal: events.signal },
  );
  surface.addEventListener(
    "pointerup",
    (event) => {
      if (pan) {
        if (event.pointerId === pan.pointerId) {
          applyPan(event);
          finishPan(true);
        }
        return;
      }
      if (penPress) {
        if (event.pointerId === penPress.pointerId) {
          previewPen(pointFromEvent(event), event.altKey);
          finishPenPress(true);
        }
        return;
      }
      if (!gesture) {
        if (active) handleUiPointer(event);
        return;
      }
      if (gesture.pointerId !== event.pointerId) return;
      preview(pointFromEvent(event), event.altKey);
      finishGesture(true);
    },
    { signal: events.signal },
  );
  surface.addEventListener(
    "pointercancel",
    (event) => {
      if (pan) {
        if (event.pointerId === pan.pointerId) finishPan(false);
        return;
      }
      if (penPress) {
        if (event.pointerId === penPress.pointerId) finishPenPress(false);
        return;
      }
      if (!gesture) {
        if (active) handleUiPointer(event);
        return;
      }
      if (gesture.pointerId === event.pointerId) finishGesture(false);
    },
    { signal: events.signal },
  );
  surface.addEventListener(
    "lostpointercapture",
    (event) => {
      if (pan) {
        if (event.pointerId === pan.pointerId) finishPan(false);
        return;
      }
      if (penPress) {
        if (event.pointerId === penPress.pointerId) finishPenPress(true);
        return;
      }
      if (!gesture) {
        if (active) handleUiPointer(event);
        return;
      }
      if (gesture.pointerId === event.pointerId) finishGesture(true);
    },
    { signal: events.signal },
  );
  surface.addEventListener(
    "pointerleave",
    () => {
      if (!pan && !gesture && !penPress) {
        toolbar.clearHover();
        zoomToolbar.clearHover();
        appearance.clearHover();
        hover = undefined;
        insertion = undefined;
        penHover = undefined;
        penClosing = false;
        surface.style.cursor = "default";
      }
    },
    { signal: events.signal },
  );
  surface.addEventListener(
    "wheel",
    (event) => {
      if (!active) return;
      event.preventDefault();
      if (
        pinch.active ||
        pan ||
        gesture ||
        penPress ||
        appearanceEdit ||
        toolbar.pointerId !== undefined ||
        zoomToolbar.pointerId !== undefined ||
        appearance.pointerId !== undefined
      )
        return;
      const point = pointFromEvent(event),
        current = currentLayout();
      if (appearance.handleWheel(event)) return;
      if (!canvasContains(point, current)) return;
      stopZoom();
      const dx =
        event.deltaX *
        (event.deltaMode === 1
          ? 16
          : event.deltaMode === 2
            ? current.body.width
            : 1);
      const dy =
        event.deltaY *
        (event.deltaMode === 1
          ? 16
          : event.deltaMode === 2
            ? current.body.height
            : 1);
      camera =
        event.ctrlKey || event.metaKey
          ? zoomCameraAt(
              camera,
              point,
              camera.zoom *
                Math.exp(-Math.max(-1000, Math.min(1000, dy)) * 0.002),
            )
          : panCamera(
              camera,
              event.shiftKey && dx === 0
                ? { x: -dy, y: 0 }
                : { x: -dx, y: -dy },
            );
      publishCamera();
    },
    { signal: events.signal, passive: false },
  );
  window.addEventListener(
    "pointerup",
    (event) => {
      if (active && pan?.pointerId === event.pointerId) {
        applyPan(event);
        finishPan(true);
      }
    },
    { capture: true, signal: events.signal },
  );
  window.addEventListener(
    "blur",
    () => {
      stopZoom();
      spaceHeld = false;
      finishPan(false);
      finishPenPress(false);
      finishGesture(true);
    },
    { signal: events.signal },
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (
        !active ||
        pinch.active ||
        event.defaultPrevented ||
        event.isComposing
      )
        return;
      if (
        event.target instanceof Element &&
        event.target.closest("#theme-panel,[data-theme-panel]")
      )
        return;
      if (event.key === "Alt" && gesture?.kind === "points") {
        preview(gesture.latest, true);
        return;
      }
      if (event.key === "Alt" && penPress) {
        previewPen(penPress.latest, true);
        return;
      }
      const target = event.target;
      const checkbox =
        target instanceof Element &&
        target.closest<HTMLInputElement>("input")?.type === "checkbox";
      if (
        !checkbox &&
        target instanceof Element &&
        target.closest("input,textarea,[contenteditable=true]")
      )
        return;
      if (appearanceEdit) return;
      if (pan) {
        if (event.key === "Escape") {
          event.preventDefault();
          finishPan(false);
        }
        return;
      }
      if (
        (event.code === "Space" || event.key === " ") &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !checkbox &&
        !(target instanceof Element && target.closest("button"))
      ) {
        if (
          !gesture &&
          !penPress &&
          toolbar.pointerId === undefined &&
          zoomToolbar.pointerId === undefined
        ) {
          event.preventDefault();
          spaceHeld = true;
          clearCanvasHover();
          surface.style.cursor = "grab";
        }
        return;
      }
      if ((event.metaKey || event.ctrlKey) && !event.altKey) {
        const key = event.key.toLowerCase();
        if (key === "z" || key === "y") {
          event.preventDefault();
          activate(key === "y" || event.shiftKey ? "redo" : "undo");
        }
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        if (tool === "pen") cancelPen();
        else if (gesture) finishGesture(false);
        else if (state().selected.length) state().selected = [];
        else onBack();
        return;
      }
      if (
        checkbox ||
        (target instanceof Element &&
          target.closest("#screen-navigation,button:not([data-path-point])"))
      )
        return;
      if (
        !gesture &&
        !penPress &&
        !event.altKey &&
        (event.key.toLowerCase() === "v" || event.key.toLowerCase() === "p")
      ) {
        event.preventDefault();
        activate(event.key.toLowerCase() === "v" ? "select" : "pen");
        return;
      }
      if (tool === "pen") {
        if (event.key === "Enter") {
          event.preventDefault();
          finishPen(false);
        }
        return;
      }
      if (
        (event.key === "Delete" || event.key === "Backspace") &&
        !gesture &&
        enabled("delete")
      ) {
        event.preventDefault();
        activate("delete");
        return;
      }
      const delta: Record<string, Point> = {
        ArrowLeft: { x: -1, y: 0 },
        ArrowRight: { x: 1, y: 0 },
        ArrowUp: { x: 0, y: -1 },
        ArrowDown: { x: 0, y: 1 },
      };
      const direction = delta[event.key];
      const selected = state().selected;
      if (!direction || !selected.length || gesture) return;
      event.preventDefault();
      const before = snapshot();
      const amount = event.shiftKey ? 10 : event.altKey || !snap ? 0.1 : 1;
      updateIconGraphic(
        id,
        translateSelection(before.graphic, selected, {
          x: direction.x * amount,
          y: direction.y * amount,
        }),
      );
      record(before);
    },
    { signal: events.signal },
  );
  window.addEventListener(
    "keyup",
    (event) => {
      if (event.code === "Space" || event.key === " ") {
        spaceHeld = false;
        if (active && !pan)
          surface.style.cursor = tool === "pen" ? "crosshair" : "default";
      }
      if (active && event.key === "Alt" && gesture?.kind === "points")
        preview(gesture.latest, false);
      if (active && event.key === "Alt" && penPress)
        previewPen(penPress.latest, false);
    },
    { signal: events.signal },
  );

  return {
    scene,
    get camera() {
      return camera;
    },
    updateMotion,
    open(next: IconId) {
      if (id === next) return;
      pinch.reset();
      stopZoom();
      finishPan(true);
      spaceHeld = false;
      appearance.finish(true);
      cancelPen();
      finishGesture(true);
      id = next;
      camera = { ...DEFAULT_CAMERA };
      hover = undefined;
      insertion = undefined;
      state();
      publishCamera();
    },
    setActive(next: boolean) {
      if (!next) {
        pinch.reset();
        stopZoom();
        spaceHeld = false;
        finishPan(true);
        appearance.finish(true);
        cancelPen();
        finishGesture(true);
        hover = undefined;
        insertion = undefined;
        toolbar.clearHover();
        zoomToolbar.clearHover();
      }
      active = next;
      refreshSemantics();
    },
    get overlay(): UiOverlay {
      if (!active) return { rectangles: [], icons: [], labels: [] };
      const current = currentLayout();
      const drawing = graphic();
      const viewBox = drawing.viewBox;
      refreshSemantics();
      const rectangles: RectNode[] = [
        {
          type: "rect",
          id: "icon-artboard",
          ...current.artboard,
          fill: { type: "solid", color: BOARD },
          stroke: { width: 1, paint: { type: "solid", color: HOVER } },
        },
      ];
      const icons: UiIcon[] = [];
      const border = themeColor("border");
      const gridColor = { ...border, a: border.a * 0.225 };
      const majorColor = { ...border, a: border.a * 0.55 };
      if (current.scale >= 4) {
        for (
          let x = Math.ceil(viewBox.x), count = 0;
          x <= viewBox.x + viewBox.width && count < 256;
          x++, count++
        ) {
          const position = iconPointToScreen(
            { x, y: viewBox.y },
            viewBox,
            current.artboard,
          );
          rectangles.push({
            type: "rect",
            id: `icon-grid-x-${x}`,
            x: position.x - 0.5,
            y: position.y,
            width: 1,
            height: current.artboard.height,
            fill: {
              type: "solid",
              color: x % 4 === 0 ? majorColor : gridColor,
            },
          });
        }
        for (
          let y = Math.ceil(viewBox.y), count = 0;
          y <= viewBox.y + viewBox.height && count < 256;
          y++, count++
        ) {
          const position = iconPointToScreen(
            { x: viewBox.x, y },
            viewBox,
            current.artboard,
          );
          rectangles.push({
            type: "rect",
            id: `icon-grid-y-${y}`,
            x: position.x,
            y: position.y - 0.5,
            width: current.artboard.width,
            height: 1,
            fill: {
              type: "solid",
              color: y % 4 === 0 ? majorColor : gridColor,
            },
          });
        }
      }
      if (current.scale > 0)
        icons.push({
          source: iconCatalog[id],
          ...current.artboard,
          color: { ...UI_TEXT_COLOR, a: UI_TEXT_COLOR.a * 0.55 },
        });

      const handles: RectNode[] = [];
      if (insertion && !gesture) {
        const position = iconPointToScreen(
          insertion.point,
          viewBox,
          current.artboard,
        );
        handles.push({
          type: "rect",
          id: "icon-insertion-preview",
          x: position.x - 4,
          y: position.y - 4,
          width: 8,
          height: 8,
          cornerRadius: 1,
          fill: { type: "solid", color: BOARD },
          stroke: {
            width: 1.5,
            paint: { type: "solid", color: UI_TEXT_COLOR },
          },
        });
      }
      const points = tool === "select" ? visiblePoints() : [];
      for (const point of points) {
        if (point.kind !== "control" || !point.anchor) continue;
        handles.push(
          lineRect(
            `icon-tether-${pointKey(point.ref)}`,
            iconPointToScreen(point.anchor, viewBox, current.artboard),
            iconPointToScreen(point.point, viewBox, current.artboard),
            HANDLE,
          ),
        );
      }
      for (const point of points) {
        const position = iconPointToScreen(
          point.point,
          viewBox,
          current.artboard,
        );
        const selected = isSelected(point.ref);
        const hovered = samePathPoint(point.ref, hover);
        const size = point.kind === "control" ? 8 : 7;
        handles.push({
          type: "rect",
          id: `icon-point-${pointKey(point.ref)}`,
          x: position.x - size / 2,
          y: position.y - size / 2,
          width: size,
          height: size,
          cornerRadius: point.kind === "control" ? size / 2 : 1,
          fill: {
            type: "solid",
            color: selected ? BLUE : hovered ? HANDLE : BOARD,
          },
          stroke: {
            width: 1.5,
            paint: {
              type: "solid",
              color: selected || hovered ? UI_TEXT_COLOR : HANDLE,
            },
          },
        });
      }
      if (gesture?.kind === "marquee" && gesture.moved) {
        handles.push({
          type: "rect",
          id: "icon-selection-marquee",
          ...marqueeBounds(gesture.start, gesture.latest),
          fill: { type: "solid", color: { ...BLUE, a: BLUE.a * 0.12 } },
          stroke: { width: 1, paint: { type: "solid", color: BLUE } },
        });
      }

      const preview = renderIconTile(id, current.previewTile, {
        id: "icon-preview-tile",
      });
      return {
        rectangles,
        icons,
        labels: [],
        clip: current.body,
        layers: [
          { rectangles: handles, icons: [], labels: [], clip: current.body },
          ...(tool === "pen"
            ? uiLayers(
                renderIconPen(
                  penAnchors,
                  penPress ? undefined : penHover,
                  penClosing,
                  viewBox,
                  current.artboard,
                ),
              ).map((layer) => ({ ...layer, clip: current.body }))
            : []),
          previewAccordion.layer,
          ...(previewAccordion.expansion > 0
            ? [
                {
                  rectangles: [],
                  icons: preview.icons,
                  labels: preview.labels,
                  clip: current.previewPanel.clip,
                },
              ]
            : []),
          ...uiLayers(appearance.overlay),
          ...uiLayers(toolbar.overlay),
          ...uiLayers(zoomToolbar.overlay),
        ],
      };
    },
    destroy() {
      pinch.reset();
      zoomMotion.destroy();
      spaceHeld = false;
      finishPan(true);
      appearance.finish(true);
      cancelPen();
      finishGesture(true);
      appearance.destroy();
      previewAccordion.destroy();
      toolbar.destroy();
      zoomToolbar.destroy();
      events.abort();
      toolbarSemantics.forEach((group) => group.remove());
      pointSemantics.remove();
    },
  };
}
