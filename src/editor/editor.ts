import { IDENTITY, intersectRects } from '../core/geometry';
import type { Point, Rect } from '../core/geometry';
import { DEFAULT_CAMERA, panCamera, screenToWorld, zoomCameraAt } from '../core/camera';
import type { Camera } from '../core/camera';
import type { RectNode, Scene } from '../scene';
import {
  getRectCorners, getRectEdgeCenters, pickCornerHandle, pickResizeEdge, pickNode,
  resizeNode, resizeNodeEdge, rotateNode, translateNode,
} from './geometry';
import type { Corner, Edge } from './geometry';
import { createRectNode, duplicateRectNode, getDrawBounds, MIN_DRAW_SIZE } from './creation';
import { createEditorView } from './view';
import { createResizeCursor } from './resize-cursor';
import type { UiOverlay } from '../ui';
import { MAX_PROPERTY_VALUE, propertyMinimum, setRectProperty } from './properties';
import type { RectProperty } from './properties';
import { isValidAppearanceChange, setAppearance } from './appearance';
import type { AppearanceChange } from './appearance';
import { getSelectionBounds, selectNodesInMarquee } from './selection';
import { arrangeNodes } from './arrangement';
import type { ArrangementAction } from './arrangement';
import { snapTranslation } from '../core/snapping';
import type { SnapGuide } from '../core/snapping';
import { snapResize } from './resize-snapping';

type Tool = 'select' | 'rectangle';
type Snapshot = { scene: Scene; selectedIds: string[] };
type PanGesture = { pointerId: number; start: Point; original: Camera };
type MarqueeGesture = {
  pointerId: number; start: Point; current: Point;
  selectedIds: string[]; additive: boolean; dragged: boolean;
};
type PropertyEdit = { id: number; original: RectNode; before: Snapshot } & (
  { kind: 'geometry'; property: RectProperty } | { kind: 'appearance' }
);
type Gesture = {
  kind: 'move' | 'resize' | 'rotate' | 'draw';
  pointerId: number;
  start: Point;
  original: RectNode;
  originals: RectNode[];
  before: Snapshot;
  corner?: Corner;
  edge?: Edge;
  grabOffset: Point;
  snapping?: { bounds: Rect | undefined; targets: Rect[]; point: Point; dragged: boolean; alt: boolean; shift: boolean };
};

export type Editor = {
  readonly scene: Scene;
  readonly camera: Camera;
  readonly overlay: UiOverlay;
  setUiOccluders(overlay: UiOverlay, external: readonly Rect[]): void;
  setActive(active: boolean): void;
  destroy(): void;
};

/** The editor owns a mutable document; selection and gestures stay out of the scene. */
export function createEditor(canvas: HTMLCanvasElement, initialScene: Scene): Editor {
  const initial = structuredClone(initialScene);
  let scene = structuredClone(initial);
  let selectedIds: string[] = [];
  let tool: Tool = 'select';
  let active = true;
  let gesture: Gesture | null = null;
  let propertyEdit: PropertyEdit | null = null;
  let camera: Camera = { ...DEFAULT_CAMERA };
  let pan: PanGesture | null = null;
  let marquee: MarqueeGesture | null = null;
  let spaceHeld = false;
  let snapGuides: SnapGuide[] = [];
  // Hover and UI always use screen coordinates; document gestures use world coordinates.
  let hoverPoint: Point | null = null;
  let nextRectangleId = 1;
  let nextPropertyEditId = 1;
  const undoStack: Snapshot[] = [];
  const redoStack: Snapshot[] = [];
  const events = new AbortController();
  const resizeCursor = createResizeCursor();
  const view = createEditorView({
    select, setTool, duplicate, deleteSelection, arrange, undo, redo, reset,
    beginPropertyEdit, previewPropertyEdit, beginAppearanceEdit, previewAppearanceEdit, endPropertyEdit,
  });
  const { surface } = view;

  function snapshot(): Snapshot {
    return { scene: structuredClone(scene), selectedIds: [...selectedIds] };
  }

  function selectedNode(): RectNode | undefined {
    return selectedIds.length === 1 ? scene.children.find((node) => node.id === selectedIds[0]) : undefined;
  }

  function selectedNodes(): RectNode[] {
    const ids = new Set(selectedIds);
    return scene.children.filter((node) => ids.has(node.id));
  }

  function activePointer(): number | undefined {
    return pan?.pointerId ?? gesture?.pointerId ?? marquee?.pointerId;
  }

  function updateCursor(): void {
    if (!active) { surface.style.cursor = 'default'; return; }
    if (pan) { surface.style.cursor = 'grabbing'; return; }
    if (marquee) { surface.style.cursor = 'crosshair'; return; }
    // Screen-space UI owns its cursor while the pointer is over its controls.
    if (!gesture && hoverPoint && view.hitUi(hoverPoint)) return;
    if (!gesture && spaceHeld) { surface.style.cursor = 'grab'; return; }
    if (tool === 'rectangle') {
      surface.style.cursor = 'crosshair';
      return;
    }
    const node = selectedNode();
    const worldHover = hoverPoint ? screenToWorld(camera, hoverPoint) : null;
    const handle = node && worldHover ? pickCornerHandle(node, worldHover, camera.zoom) : undefined;
    const edge = !handle && node && worldHover ? pickResizeEdge(node, worldHover, camera.zoom) : undefined;
    if (gesture) {
      surface.style.cursor = gesture.kind === 'rotate' ? 'var(--rotation-cursor)'
        : gesture.kind === 'resize' ? resizeCursor(node ?? gesture.original, gesture.edge ?? gesture.corner!) : 'grabbing';
    } else if (handle && node) {
      surface.style.cursor = handle.kind === 'rotate' ? 'var(--rotation-cursor)' : resizeCursor(node, handle.corner);
    } else if (edge && node) {
      surface.style.cursor = resizeCursor(node, edge);
    } else {
      surface.style.cursor = worldHover && pickNode(scene.children, worldHover) ? 'move' : 'default';
    }
  }

  function publish(): void {
    view.update(scene, selectedIds, {
      active,
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
      hasSelection: selectedIds.length > 0,
      selectionCount: selectedIds.length,
      tool,
      gesture: pan ? 'pan' : marquee ? 'marquee' : gesture?.kind ?? null,
      marquee: marquee?.dragged ? getDrawBounds(marquee.start, marquee.current) : undefined,
      snapGuides,
      propertyEditId: propertyEdit?.id,
    }, camera);
    updateCursor();
  }

  function record(before: Snapshot): void {
    undoStack.push(before);
    if (undoStack.length > 100) undoStack.shift();
    redoStack.length = 0;
  }

  function restore(state: Snapshot): void {
    scene = structuredClone(state.scene);
    const ids = new Set(state.selectedIds);
    selectedIds = scene.children.filter((node) => ids.has(node.id)).map((node) => node.id);
    tool = 'select';
    publish();
  }

  function replaceNode(node: RectNode): void {
    scene = { ...scene, children: scene.children.map((child) => child.id === node.id ? node : child) };
  }

  function replaceNodes(nodes: readonly RectNode[]): void {
    const replacements = new Map(nodes.map((node) => [node.id, node]));
    scene = { ...scene, children: scene.children.map((node) => replacements.get(node.id) ?? node) };
  }

  function nodeChanged(original: RectNode, current: RectNode): boolean {
    const a = original.transform ?? IDENTITY;
    const b = current.transform ?? IDENTITY;
    return (['x', 'y', 'width', 'height'] as const)
      .some((key) => Math.abs(original[key] - current[key]) > 1e-9)
      || Math.abs((original.cornerRadius ?? 0) - (current.cornerRadius ?? 0)) > 1e-9
      || JSON.stringify(original.fill) !== JSON.stringify(current.fill)
      || JSON.stringify(original.stroke) !== JSON.stringify(current.stroke)
      || JSON.stringify(original.dropShadow) !== JSON.stringify(current.dropShadow)
      || JSON.stringify(original.fillAlternate) !== JSON.stringify(current.fillAlternate)
      || JSON.stringify(original.strokeAlternate) !== JSON.stringify(current.strokeAlternate)
      || (original.fillEnabled ?? true) !== (current.fillEnabled ?? true)
      || (original.strokeEnabled ?? true) !== (current.strokeEnabled ?? true)
      || (['a', 'b', 'c', 'd', 'tx', 'ty'] as const)
      .some((key) => Math.abs(a[key] - b[key]) > 1e-9);
  }

  function endGesture(commit: boolean): void {
    const finished = gesture;
    if (!finished) return;
    // Clear first: a normal release also fires lostpointercapture.
    gesture = null;
    snapGuides = [];
    const current = scene.children.find((node) => node.id === finished.original.id);
    const changed = current && (finished.kind === 'draw'
      ? current.width * camera.zoom >= MIN_DRAW_SIZE && current.height * camera.zoom >= MIN_DRAW_SIZE
      : finished.originals.some((original) => {
        const node = scene.children.find((node) => node.id === original.id);
        return node && nodeChanged(original, node);
      }));
    if (commit && changed) {
      record(finished.before);
      if (finished.kind === 'draw') tool = 'select';
    } else {
      scene = finished.before.scene;
      selectedIds = [...finished.before.selectedIds];
    }
    if (surface.hasPointerCapture(finished.pointerId)) surface.releasePointerCapture(finished.pointerId);
    publish();
  }

  function endPan(commit: boolean): void {
    const finished = pan;
    if (!finished) return;
    pan = null;
    if (!commit) camera = finished.original;
    if (surface.hasPointerCapture(finished.pointerId)) surface.releasePointerCapture(finished.pointerId);
    publish();
  }

  function endMarquee(commit: boolean): void {
    const finished = marquee;
    if (!finished) return;
    marquee = null;
    if (!commit) selectedIds = [...finished.selectedIds];
    if (surface.hasPointerCapture(finished.pointerId)) surface.releasePointerCapture(finished.pointerId);
    publish();
  }

  function beginPropertyEdit(property: RectProperty): boolean {
    if (!active) return false;
    if (gesture || pan || marquee || !selectedNode()) return false;
    endPropertyEdit(true);
    propertyEdit = {
      id: nextPropertyEditId++, kind: 'geometry', property,
      original: structuredClone(selectedNode()!), before: snapshot(),
    };
    publish();
    return true;
  }

  function previewPropertyEdit(value: number): void {
    if (!active) return;
    if (propertyEdit?.kind !== 'geometry' || !Number.isFinite(value)
      || value < propertyMinimum(propertyEdit.property) || value > MAX_PROPERTY_VALUE) return;
    // Every preview starts from the original geometry/paint to avoid cumulative drift.
    replaceNode(setRectProperty(propertyEdit.original, propertyEdit.property, value));
    publish();
  }

  function beginAppearanceEdit(): number | null {
    if (!active) return null;
    if (gesture || pan || marquee || !selectedNode()) return null;
    endPropertyEdit(true);
    const id = nextPropertyEditId++;
    propertyEdit = { id, kind: 'appearance', original: structuredClone(selectedNode()!), before: snapshot() };
    publish();
    return id;
  }

  function previewAppearanceEdit(change: AppearanceChange): void {
    if (!active) return;
    if (propertyEdit?.kind !== 'appearance' || !isValidAppearanceChange(change)) return;
    // A paint editor can change both stops and modes in one session. Compose those
    // changes, while numeric drafts keep their original opacity ratios and values.
    const base = change.kind === 'color' || change.kind === 'paintMode'
      ? scene.children.find((node) => node.id === propertyEdit!.original.id) : propertyEdit.original;
    if (!base) return;
    replaceNode(setAppearance(base, change));
    publish();
  }

  function endPropertyEdit(commit: boolean): void {
    const finished = propertyEdit;
    if (!finished) return;
    propertyEdit = null;
    const current = scene.children.find((node) => node.id === finished.original.id);
    if (commit && current && nodeChanged(finished.original, current)) record(finished.before);
    else {
      scene = finished.before.scene;
      selectedIds = [...finished.before.selectedIds];
    }
    publish();
  }

  function select(id: string, toggle = false): void {
    if (!active) return;
    endPropertyEdit(true);
    endPan(false);
    endGesture(false);
    endMarquee(false);
    tool = 'select';
    if (!scene.children.some((node) => node.id === id)) selectedIds = [];
    else if (toggle) selectedIds = selectedIds.includes(id) ? selectedIds.filter((selected) => selected !== id) : [...selectedIds, id];
    else selectedIds = [id];
    publish();
    surface.focus({ preventScroll: true });
  }

  function setTool(next: Tool): void {
    if (!active) return;
    endPropertyEdit(true);
    endPan(false);
    endGesture(false);
    endMarquee(false);
    tool = next;
    publish();
    surface.focus({ preventScroll: true });
  }

  function allocateId(): string {
    let id: string;
    do { id = `rectangle-${nextRectangleId++}`; }
    while (scene.children.some((node) => node.id === id));
    return id;
  }

  function duplicate(): void {
    if (!active) return;
    if (gesture || pan || marquee) return;
    endPropertyEdit(true);
    const nodes = selectedNodes();
    if (!nodes.length) return;
    record(snapshot());
    const copies = nodes.map((node) => duplicateRectNode(node, allocateId()));
    scene = { ...scene, children: [...scene.children, ...copies] };
    selectedIds = copies.map((node) => node.id);
    tool = 'select';
    publish();
    surface.focus({ preventScroll: true });
  }

  function deleteSelection(): void {
    if (!active) return;
    if (gesture || pan || marquee || !selectedIds.length) return;
    endPropertyEdit(true);
    record(snapshot());
    const ids = new Set(selectedIds);
    scene = { ...scene, children: scene.children.filter((node) => !ids.has(node.id)) };
    selectedIds = [];
    tool = 'select';
    publish();
    surface.focus({ preventScroll: true });
  }

  function arrange(action: ArrangementAction): void {
    if (!active) return;
    if (gesture || pan || marquee || tool !== 'select') return;
    endPropertyEdit(true);
    const nodes = selectedNodes();
    const arranged = arrangeNodes(nodes, action);
    if (!arranged.some((node, index) => nodeChanged(nodes[index], node))) return;
    record(snapshot());
    replaceNodes(arranged);
    publish();
    surface.focus({ preventScroll: true });
  }

  function undo(): void {
    if (!active) return;
    if (propertyEdit) { endPropertyEdit(false); return; }
    if (pan) { endPan(false); return; }
    if (marquee) { endMarquee(false); return; }
    if (gesture) { endGesture(false); return; }
    const previous = undoStack.pop();
    if (!previous) return;
    redoStack.push(snapshot());
    restore(previous);
  }

  function redo(): void {
    if (!active) return;
    if (gesture || pan || marquee) return;
    endPropertyEdit(true);
    const next = redoStack.pop();
    if (!next) return;
    undoStack.push(snapshot());
    restore(next);
  }

  function reset(): void {
    if (!active) return;
    endPropertyEdit(true);
    endPan(false);
    endGesture(false);
    endMarquee(false);
    camera = { ...DEFAULT_CAMERA };
    tool = 'select';
    if (JSON.stringify(scene) !== JSON.stringify(initial)) {
      record(snapshot());
      scene = structuredClone(initial);
    }
    selectedIds = [];
    publish();
    surface.focus({ preventScroll: true });
  }

  function screenPoint(event: MouseEvent): Point {
    const bounds = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) * canvas.clientWidth / bounds.width,
      y: (event.clientY - bounds.top) * canvas.clientHeight / bounds.height,
    };
  }

  function gestureSnapping(nodes: readonly RectNode[], point: Point, event: PointerEvent): NonNullable<Gesture['snapping']> {
    const movingIds = new Set(nodes.map((node) => node.id));
    const viewport = {
      ...screenToWorld(camera, { x: 0, y: 0 }),
      width: canvas.clientWidth / camera.zoom, height: canvas.clientHeight / camera.zoom,
    };
    const targets = scene.children.filter((node) => !movingIds.has(node.id))
      .flatMap((node) => {
        const bounds = getSelectionBounds([node]);
        return bounds && intersectRects(bounds, viewport) ? [bounds] : [];
      });
    return { bounds: getSelectionBounds(nodes), targets, point, dragged: false, alt: event.altKey, shift: event.shiftKey };
  }

  function applyMove(point: Point, bypass: boolean): void {
    if (gesture?.kind !== 'move') return;
    const raw = { x: point.x - gesture.start.x, y: point.y - gesture.start.y };
    const snapping = gesture.snapping;
    snapGuides = [];
    let delta = raw;
    if (snapping) {
      snapping.point = point;
      snapping.alt = bypass;
      // Selecting a shape must never pull it into a nearby alignment.
      snapping.dragged ||= Math.hypot(raw.x, raw.y) * camera.zoom >= 3;
      if (snapping.dragged && snapping.bounds && !bypass) {
        const result = snapTranslation(snapping.bounds, raw, snapping.targets, camera.zoom);
        delta = result.delta;
        snapGuides = result.guides;
      }
    }
    // Every sample starts from the gesture's originals, including modifier changes.
    replaceNodes(gesture.originals.map((node) => translateNode(node, delta)));
    publish();
  }

  function applyResize(point: Point, bypass: boolean, lockAspect: boolean): void {
    if (gesture?.kind !== 'resize') return;
    const { original, edge, corner, snapping, grabOffset } = gesture;
    const resizePoint = { x: point.x + grabOffset.x, y: point.y + grabOffset.y };
    const minimum = MIN_DRAW_SIZE / camera.zoom;
    let next = edge ? resizeNodeEdge(original, edge, resizePoint, minimum)
      : resizeNode(original, corner!, resizePoint, lockAspect, minimum);
    snapGuides = [];
    if (snapping) {
      snapping.point = point;
      snapping.alt = bypass;
      snapping.shift = lockAspect;
      const start = edge ? getRectEdgeCenters(original)[edge] : getRectCorners(original)[corner!];
      const handle = edge ? getRectEdgeCenters(next)[edge] : getRectCorners(next)[corner!];
      // Tangential edge motion and handle clicks must not create a size change.
      snapping.dragged ||= Math.hypot(handle.x - start.x, handle.y - start.y) * camera.zoom >= 3;
      if (snapping.dragged && !bypass) {
        const result = snapResize(original, edge ?? corner!, resizePoint, snapping.targets, camera.zoom, lockAspect, minimum);
        next = result.node;
        snapGuides = result.guides;
      }
    }
    replaceNode(next);
    publish();
  }

  function applySnapModifier(key: string, pressed: boolean): boolean {
    const snapping = gesture?.snapping;
    if (!snapping || (key !== 'Alt' && key !== 'Shift')) return false;
    if (gesture?.kind === 'move' && key === 'Alt') {
      applyMove(snapping.point, pressed);
      return true;
    }
    if (gesture?.kind === 'resize') {
      applyResize(snapping.point, key === 'Alt' ? pressed : snapping.alt, key === 'Shift' ? pressed : snapping.shift);
      return true;
    }
    return false;
  }

  function applyGesture(event: PointerEvent): void {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    hoverPoint = screenPoint(event);
    const point = screenToWorld(camera, hoverPoint);
    const { original, start, kind } = gesture;
    let next: RectNode;
    if (kind === 'draw') {
      next = { ...original, ...getDrawBounds(start, point, event.shiftKey) };
    } else if (kind === 'move') {
      applyMove(point, event.altKey);
      return;
    } else if (kind === 'resize') {
      applyResize(point, event.altKey, event.shiftKey);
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
    marquee.dragged ||= Math.hypot(marquee.current.x - marquee.start.x, marquee.current.y - marquee.start.y) * camera.zoom >= 3;
    if (marquee.dragged) {
      const hits = selectNodesInMarquee(scene.children, getDrawBounds(marquee.start, marquee.current));
      const ids = new Set(marquee.additive ? [...marquee.selectedIds, ...hits] : hits);
      selectedIds = scene.children.filter((node) => ids.has(node.id)).map((node) => node.id);
    }
    publish();
  }

  function applyPan(event: PointerEvent): void {
    if (!pan || event.pointerId !== pan.pointerId) return;
    hoverPoint = screenPoint(event);
    camera = panCamera(pan.original, { x: hoverPoint.x - pan.start.x, y: hoverPoint.y - pan.start.y });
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
      endGesture(true);
    } else if (marquee?.pointerId === event.pointerId) {
      applyMarquee(event);
      endMarquee(true);
    } else return false;
    view.handleUiPointer(event);
    updateCursor();
    return true;
  }

  surface.addEventListener('pointerdown', (event) => {
    if (!active) return;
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
    if (view.handleUiPointer(event)) return;
    endPropertyEdit(true);
    event.preventDefault();
    surface.focus({ preventScroll: true });
    if (spaceHeld) {
      pan = { pointerId: event.pointerId, start: hoverPoint, original: camera };
      surface.setPointerCapture(event.pointerId);
      publish();
      return;
    }
    const point = screenToWorld(camera, hoverPoint);
    if (tool === 'rectangle') {
      const before = snapshot();
      const original = createRectNode(allocateId(), getDrawBounds(point, point));
      scene = { ...scene, children: [...scene.children, original] };
      selectedIds = [original.id];
      gesture = {
        kind: 'draw', pointerId: event.pointerId, start: point, original, originals: [original], before,
        grabOffset: { x: 0, y: 0 },
      };
      surface.setPointerCapture(event.pointerId);
      publish();
      return;
    }
    let node = selectedNode();
    // Existing transform handles keep Shift's resize/rotation constraints.
    const handle = node ? pickCornerHandle(node, point, camera.zoom) : undefined;
    const edge = !handle && node ? pickResizeEdge(node, point, camera.zoom) : undefined;
    let kind: Gesture['kind'] = 'move';
    let corner: Corner | undefined;
    let grabOffset = { x: 0, y: 0 };
    if (node && handle?.kind === 'rotate') {
      kind = 'rotate';
    } else if (node && handle?.kind === 'resize') {
      kind = 'resize';
      corner = handle.corner;
      const position = getRectCorners(node)[corner];
      grabOffset = { x: position.x - point.x, y: position.y - point.y };
    } else if (node && edge) {
      kind = 'resize';
      const position = getRectEdgeCenters(node)[edge];
      grabOffset = { x: position.x - point.x, y: position.y - point.y };
    } else {
      node = pickNode(scene.children, point);
      if (!node) {
        marquee = {
          pointerId: event.pointerId, start: point, current: point,
          selectedIds: [...selectedIds], additive: event.shiftKey, dragged: false,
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
      const originals = structuredClone(kind === 'move' ? selectedNodes() : [node]);
      gesture = {
        kind, pointerId: event.pointerId, start: point,
        original: structuredClone(node),
        originals,
        before: snapshot(), corner, edge, grabOffset,
        snapping: kind === 'move' || kind === 'resize' ? gestureSnapping(originals, point, event) : undefined,
      };
      surface.setPointerCapture(event.pointerId);
    }
    publish();
  }, { signal: events.signal });

  surface.addEventListener('pointermove', (event) => {
    if (!active) return;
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
    if (pan) { applyPan(event); return; }
    if (marquee) { applyMarquee(event); return; }
    if (gesture) {
      applyGesture(event);
    } else {
      hoverPoint = screenPoint(event);
      if (view.handleUiPointer(event)) return;
      updateCursor();
    }
  }, { signal: events.signal });

  surface.addEventListener('pointerleave', () => {
    if (!active) return;
    if (!gesture && !pan && !marquee) {
      hoverPoint = null;
      view.clearUiHover();
      updateCursor();
    }
  }, { signal: events.signal });

  surface.addEventListener('pointerup', (event) => {
    if (!active) return;
    if (finishPointer(event) || gesture || pan || marquee) return;
    hoverPoint = screenPoint(event);
    if (view.handleUiPointer(event)) updateCursor();
  }, { signal: events.signal });
  // Releases outside the surface can still finish an edit if capture was interrupted.
  // Clearing the active gesture makes the later surface/implicit-release events harmless.
  window.addEventListener('pointerup', finishPointer, { signal: events.signal, capture: true });
  surface.addEventListener('pointercancel', (event) => {
    if (!active) return;
    if (pan?.pointerId === event.pointerId) endPan(false);
    else if (gesture?.pointerId === event.pointerId) endGesture(true);
    else if (marquee?.pointerId === event.pointerId) endMarquee(true);
    else if (!gesture) view.handleUiPointer(event);
  }, { signal: events.signal });
  surface.addEventListener('lostpointercapture', (event) => {
    if (!active) return;
    if (pan?.pointerId === event.pointerId) endPan(false);
    // Capture/focus loss is an interruption, not a request to undo visible work.
    // These events need not carry a useful position, so retain the last applied sample.
    else if (gesture?.pointerId === event.pointerId) endGesture(true);
    else if (marquee?.pointerId === event.pointerId) endMarquee(true);
    else if (!gesture) view.handleUiPointer(event);
  }, { signal: events.signal });
  surface.addEventListener('wheel', (event) => {
    if (!active) return;
    // Prevent page scrolling/zoom even when a captured edit freezes the camera.
    event.preventDefault();
    if (gesture || pan || marquee || view.handleUiWheel(event)) return;
    hoverPoint = screenPoint(event);
    const unitX = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? canvas.clientWidth : 1;
    const unitY = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? canvas.clientHeight : 1;
    const dx = event.deltaX * unitX;
    const dy = event.deltaY * unitY;
    if (event.ctrlKey || event.metaKey) {
      // Browser trackpad pinches arrive as Ctrl+wheel; keep their pointer anchor fixed.
      camera = zoomCameraAt(camera, hoverPoint, camera.zoom * Math.exp(-Math.max(-1000, Math.min(1000, dy)) * 0.002));
    } else {
      camera = panCamera(camera, event.shiftKey && dx === 0 ? { x: -dy, y: 0 } : { x: -dx, y: -dy });
    }
    publish();
  }, { signal: events.signal, passive: false });
  window.addEventListener('blur', () => {
    if (!active) return;
    spaceHeld = false;
    endPan(false);
    endGesture(true);
    endMarquee(true);
    updateCursor();
  }, { signal: events.signal });
  window.addEventListener('keyup', (event) => {
    if (!active) return;
    if (applySnapModifier(event.key, false)) return;
    if (event.code !== 'Space' && event.key !== ' ') return;
    spaceHeld = false;
    updateCursor();
  }, { signal: events.signal });

  window.addEventListener('keydown', (event) => {
    if (!active) return;
    if (event.isComposing || event.defaultPrevented) return;
    const target = event.target;
    if (target instanceof Element && target.closest('#theme-panel,[data-theme-panel]')) return;
    if (target instanceof HTMLElement
      && (target.isContentEditable || target.closest('input, textarea, select'))) return;
    if (applySnapModifier(event.key, true)) {
      event.preventDefault();
      return;
    }
    if ((event.code === 'Space' || event.key === ' ') && !event.metaKey && !event.ctrlKey && !event.altKey) {
      // Native buttons keep Space activation, including the visually hidden UI controls.
      if (target instanceof Element && target.closest('button, [role="button"]')) return;
      event.preventDefault();
      spaceHeld = true;
      updateCursor();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) redo(); else undo();
      return;
    }
    if ((event.ctrlKey && !event.metaKey) && !event.altKey && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      redo();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'd') {
      event.preventDefault();
      if (!event.repeat) duplicate();
      return;
    }
    if (event.key === 'Escape' && !event.repeat) {
      event.preventDefault();
      if (propertyEdit) { endPropertyEdit(false); return; }
      if (pan) { endPan(false); return; }
      if (marquee) { endMarquee(false); return; }
      if (gesture) endGesture(false);
      else if (tool === 'select') selectedIds = [];
      tool = 'select';
      publish();
      return;
    }
    if (gesture || pan || marquee || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key.toLowerCase() === 'r' || event.key.toLowerCase() === 'v') {
      event.preventDefault();
      if (!event.repeat) setTool(event.key.toLowerCase() === 'r' ? 'rectangle' : 'select');
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      deleteSelection();
      return;
    }
    if (tool !== 'select' || propertyEdit) return;
    const nodes = selectedNodes();
    if (!nodes.length) return;
    const steps: Record<string, Point> = {
      ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 },
      ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
    };
    const delta = steps[event.key];
    if (!delta) return;
    event.preventDefault();
    const amount = event.shiftKey ? 10 : 1;
    record(snapshot());
    replaceNodes(nodes.map((node) => translateNode(node, { x: delta.x * amount, y: delta.y * amount })));
    publish();
  }, { signal: events.signal });

  publish();
  return {
    get scene() { return scene; },
    get camera() { return camera; },
    get overlay() { return view.overlay; },
    setUiOccluders: view.setUiOccluders,
    setActive(next) {
      if (active === next) return;
      active = next;
      if (!active) {
        // Switching screens retains the last visible preview and its one undo step.
        // Clear gesture owners before releasing capture or hiding their controls.
        endPropertyEdit(true);
        endPan(true);
        endGesture(true);
        endMarquee(true);
        spaceHeld = false;
        hoverPoint = null;
        snapGuides = [];
        view.clearUiHover();
      }
      publish();
    },
    destroy() {
      events.abort();
      endPropertyEdit(false);
      endPan(false);
      endGesture(false);
      endMarquee(false);
      view.destroy();
    },
  };
}
