import type { Point, Rect } from '../core/geometry';
import { appContentBounds } from '../app-layout';
import { worldToScreen } from '../core/camera';
import type { Camera } from '../core/camera';
import type { SnapGuide } from '../core/snapping';
import type { FrameLayout, FrameLayoutMode, Scene, SceneNode, TextSizing } from '../scene';
import { stackChildGeometry } from '../frame-layout';
import type { StackChildGeometry } from '../frame-layout';
import type { IconId } from '../icons';
import type { FontFamilyId } from '../font';
import { uiLayers } from '../ui';
import type { UiOverlay } from '../ui';
import { getNodeMetrics, getRectCorners, getRectEdgeCenters, pickResizeEdge } from './geometry';
import type { Corner, Edge } from './geometry';
import { createToolbar } from './toolbar';
import { createZoomToolbar } from './zoom-toolbar';
import type { EditorOptions } from './editor';
import type { EditorTool } from './toolbar-layout';
import { createLayersPanel } from './layers-panel';
import { createPropertiesInspector } from './properties-inspector';
import type { NodeProperty, PropertyValue } from './properties';
import { openTextInput } from './text-input';
import { layoutOutlineText } from '../text-layout';
import type { AppearanceChange } from './appearance';
import type { PaintPickerChange } from '../ui/color-picker';
import { getSelectionBounds } from './selection';
import { createArrangementPanel } from './arrangement-panel';
import type { ArrangementAction } from './arrangement';
import type { OrderingAction } from './ordering';
import { findNode, selectionRoots } from './scene-tree';

export type EditorActions = {
  select(id: string, toggle?: boolean): void;
  selectLayers(ids: readonly string[]): void;
  renameLayer(id: string, name: string): boolean;
  setTool(tool: EditorTool): void;
  toggleSnap(): void;
  duplicate(): void;
  frameSelection(): void;
  unframeSelection(): void;
  deleteSelection(): void;
  arrange(action: ArrangementAction): void;
  order(action: OrderingAction): void;
  reorder(ids: readonly string[], insertionIndex: number): void;
  moveLayers(ids: readonly string[], parentId: string | null, insertionIndex: number): boolean;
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
  setFrameLayoutAlignment(align: NonNullable<FrameLayout['align']>): void;
  setStackFill(enabled: boolean): void;
  setFontFamily(family: FontFamilyId): void;
  setIcon(iconId: IconId): void;
  beginPropertyEdit(property: NodeProperty): boolean;
  previewPropertyEdit(value: PropertyValue): void;
  endPropertyEdit(commit: boolean): void;
  beginAppearanceEdit(): number | null;
  previewAppearanceEdit(change: AppearanceChange): void;
  importFillImage(file: File, sessionId: number, signal?: AbortSignal): Promise<boolean>;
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
  gesture: 'move' | 'resize' | 'rotate' | 'draw' | 'pan' | 'pinch' | 'marquee' | null;
  marquee?: Rect;
  snapGuides?: readonly SnapGuide[];
  propertyEditId?: number;
  editingTextId?: string;
};

export type EditorView = {
  surface: SVGSVGElement;
  readonly overlay: UiOverlay;
  readonly hasUiPointer: boolean;
  readonly isLayerDragging: boolean;
  cancelLayerDrag(): boolean;
  setUiOccluders(overlay: UiOverlay, external: readonly Rect[]): void;
  hitUi(point: Point): boolean;
  hitText(point: Point): boolean;
  selectText(event: PointerEvent, point: Point): boolean;
  handleUiPointer(event: PointerEvent): boolean;
  handleUiWheel(event: WheelEvent): boolean;
  clearUiHover(): void;
  update(scene: Scene, selectedIds: readonly string[], state: EditorViewState, camera: Camera): void;
  destroy(): void;
};

const SVG_NS = 'http://www.w3.org/2000/svg';
const CORNERS: Corner[] = ['nw', 'ne', 'se', 'sw'];
const EDGES: Edge[] = ['n', 'e', 's', 'w'];

function svg<K extends keyof SVGElementTagNameMap>(
  tag: K, attributes: Record<string, string>,
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
}

function move(element: SVGElement, point: Point): void {
  element.setAttribute('transform', `translate(${point.x} ${point.y})`);
}

export function createEditorView(actions: EditorActions, options: EditorOptions = {}): EditorView {
  const surface = document.querySelector<SVGSVGElement>('#editor-surface')!;
  let toolbarState: EditorViewState | undefined;
  let zoom = 1;
  const toolbar = createToolbar(surface, actions, options.motion);
  const zoomToolbar = createZoomToolbar(surface, actions, options.motion);
  const layers = createLayersPanel(surface, actions, options, (dragging) => {
    if (toolbarState) toolbar.update(toolbarState, dragging);
    zoomToolbar.update(zoom, dragging || toolbarState?.gesture !== null);
  }, toolbar.layout);
  const properties = createPropertiesInspector(surface, actions, options.motion, toolbar.layout);
  const arrangement = createArrangementPanel(surface, actions, options.motion, toolbar.layout);
  const controls = [toolbar, zoomToolbar, properties, arrangement, layers];
  const events = new AbortController();
  const headings = [layers.trigger.closest('h2')!, properties.trigger.closest('h2')!, arrangement.trigger.closest('h2')!];
  let pointerOwner: { control: typeof controls[number]; pointerId: number } | undefined;
  let propertyTarget: Scene | SceneNode | undefined;
  let propertyStack: StackChildGeometry | undefined;
  let textInput: ReturnType<typeof openTextInput> | undefined;
  let propertyDisabled = false;
  let propertyEditId: number | undefined;
  let active = true;
  function pointFromEvent(event: MouseEvent): Point {
    const bounds = surface.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) * surface.clientWidth / bounds.width,
      y: (event.clientY - bounds.top) * surface.clientHeight / bounds.height,
    };
  }
  function updateProperties(): void {
    properties.update(active ? propertyTarget : undefined, propertyDisabled, propertyEditId, propertyStack);
  }
  // Native accordion buttons sit above the SVG surface. Cut the open GPU popup out of
  // their hit regions so covered options and any exposed part of a header both work.
  let previousClip = '';
  function updateHeaderHits(): void {
    const popup = properties.popupBounds;
    const clip = popup
      ? `path(evenodd, "M0 0 H${surface.clientWidth} V${surface.clientHeight} H0 Z M${popup.x} ${popup.y} h${popup.width} v${popup.height} h${-popup.width} Z")`
      : '';
    if (clip !== previousClip) {
      for (const heading of headings) heading.style.clipPath = clip;
      previousClip = clip;
    }
  }
  for (const panel of [layers, properties, arrangement]) {
    panel.trigger.addEventListener('wheel', (event) => {
      if (!pointerOwner && !event.ctrlKey && !event.metaKey) panel.handleWheel(event);
      event.preventDefault();
    }, { passive: false, signal: events.signal });
  }
  const definitions = svg('defs', {});
  const mask = svg('mask', {
    id: 'editor-selection-mask', maskUnits: 'userSpaceOnUse',
    maskContentUnits: 'userSpaceOnUse', 'mask-type': 'luminance', x: '0', y: '0',
  });
  const maskViewport = svg('rect', { x: '0', y: '0', fill: 'white' });
  const maskOccluders = svg('g', { fill: 'black' });
  mask.append(maskViewport, maskOccluders);
  definitions.append(mask);
  surface.append(definitions);
  const selection = svg('g', {
    visibility: 'hidden', 'pointer-events': 'none', 'aria-hidden': 'true',
    mask: 'url(#editor-selection-mask)',
  });
  const outlines = svg('g', { 'data-selection-outlines': '' });
  const nodeOutlines = new Map<string, SVGPolygonElement>();
  const sharedOutline = svg('rect', {
    'data-selection-bounds': '', visibility: 'hidden',
    fill: 'none', stroke: 'var(--theme-accent, #1687ff)', 'stroke-width': '1',
    'vector-effect': 'non-scaling-stroke',
  });
  selection.append(outlines, sharedOutline);

  const handles = new Map<Corner | Edge, SVGGElement>();
  for (const name of [...CORNERS, ...EDGES]) {
    const handle = svg('g', { 'data-handle': name });
    // Visuals only: the controller owns corner disks and edge hit bands.
    handle.append(svg('rect', {
      x: '-4', y: '-4', width: '8', height: '8',
      fill: 'var(--theme-text, white)', stroke: 'var(--theme-accent, #1687ff)', 'stroke-width': '1.5',
    }));
    selection.append(handle);
    handles.set(name, handle);
  }
  surface.append(selection);
  const marquee = svg('rect', {
    'data-selection-marquee': '', visibility: 'hidden',
    'pointer-events': 'none', 'aria-hidden': 'true',
    mask: 'url(#editor-selection-mask)',
    fill: 'var(--theme-accent, #1687ff)', 'fill-opacity': '0.12', stroke: 'var(--theme-accent, #1687ff)', 'stroke-width': '1',
    'vector-effect': 'non-scaling-stroke',
  });
  surface.append(marquee);
  const snapGuides = svg('g', {
    'data-snap-guides': '', visibility: 'hidden',
    'pointer-events': 'none', 'aria-hidden': 'true',
    mask: 'url(#editor-selection-mask)',
    fill: 'none', stroke: '#ff64c4', 'stroke-width': '1',
  });
  const guidePaths = new Map<'x' | 'y', SVGPathElement>();
  for (const axis of ['x', 'y'] as const) {
    const path = svg('path', {
      'data-snap-guide': axis, visibility: 'hidden',
      'vector-effect': 'non-scaling-stroke',
    });
    snapGuides.append(path);
    guidePaths.set(axis, path);
  }
  surface.append(snapGuides);

  function updateSnapGuides(state: EditorViewState, camera: Camera): void {
    const guides = state.gesture === 'move' || state.gesture === 'resize' ? state.snapGuides ?? [] : [];
    const visibleAxes = new Set<'x' | 'y'>();
    for (const guide of guides) {
      if (visibleAxes.has(guide.axis) || ![guide.position, guide.start, guide.end].every(Number.isFinite)) continue;
      const start = worldToScreen(camera, guide.axis === 'x'
        ? { x: guide.position, y: guide.start } : { x: guide.start, y: guide.position });
      const end = worldToScreen(camera, guide.axis === 'x'
        ? { x: guide.position, y: guide.end } : { x: guide.end, y: guide.position });
      // Coordinates and endpoint crosses are in screen pixels at every camera zoom.
      const cross = (point: Point) => `M${point.x - 3} ${point.y}H${point.x + 3}M${point.x} ${point.y - 3}V${point.y + 3}`;
      const path = guidePaths.get(guide.axis)!;
      path.setAttribute('d', `M${start.x} ${start.y}L${end.x} ${end.y}${cross(start)}${cross(end)}`);
      path.dataset.position = String(guide.position);
      path.dataset.start = String(guide.start);
      path.dataset.end = String(guide.end);
      visibleAxes.add(guide.axis);
    }
    for (const [axis, path] of guidePaths) path.setAttribute('visibility', visibleAxes.has(axis) ? 'visible' : 'hidden');
    snapGuides.setAttribute('visibility', visibleAxes.size ? 'visible' : 'hidden');
  }

  function positionRect(element: SVGRectElement, rect: Rect, camera: Camera): void {
    const origin = worldToScreen(camera, rect);
    element.setAttribute('x', String(origin.x));
    element.setAttribute('y', String(origin.y));
    element.setAttribute('width', String(rect.width * camera.zoom));
    element.setAttribute('height', String(rect.height * camera.zoom));
  }

  let clipSize = '';
  function updateClip(overlay: UiOverlay, external: readonly Rect[]): void {
    const width = surface.clientWidth;
    const height = surface.clientHeight;
    const occluders = [...external, ...uiLayers(overlay).flatMap((layer) => layer.rectangles)
      .filter((rect) => ['ui-toolbar', 'ui-toolbar-secondary', 'ui-zoom-toolbar', 'ui-layers-panel', 'ui-properties-panel', 'ui-color-picker', 'ui-arrangement-panel'].includes(rect.id)
        || rect.id.endsWith('-trigger-popover') || rect.id.endsWith('-select-popup'))];
    const radius = (rect: Rect) => 'cornerRadius' in rect && typeof rect.cornerRadius === 'number' ? rect.cornerRadius : 0;
    const size = `${width},${height};${occluders.map((rect) => `${rect.x},${rect.y},${rect.width},${rect.height},${radius(rect)}`).join(';')}`;
    if (size === clipSize) return;
    clipSize = size;
    // Black rectangles form a union, so overlapping panels never expose handles.
    for (const element of [mask, maskViewport]) {
      element.setAttribute('width', String(width));
      element.setAttribute('height', String(height));
    }
    const content = appContentBounds(width, height);
    maskViewport.setAttribute('x', String(content.x));
    maskViewport.setAttribute('y', String(content.y));
    maskViewport.setAttribute('width', String(content.width));
    maskViewport.setAttribute('height', String(content.height));
    maskOccluders.replaceChildren(...occluders.map((rect) => svg('rect', {
      x: String(rect.x), y: String(rect.y),
      width: String(rect.width), height: String(rect.height),
      rx: String(radius(rect)), ry: String(radius(rect)),
    })));
  }
  return {
    surface,
    // Shared GPU chrome must also hide SVG selection graphics above the canvas.
    setUiOccluders: updateClip,
    get hasUiPointer() { return pointerOwner !== undefined; },
    get isLayerDragging() { return layers.isDragging; },
    cancelLayerDrag() {
      const canceled = layers.cancelDrag();
      if (canceled && pointerOwner?.control === layers) pointerOwner = undefined;
      return canceled;
    },
    get overlay() {
      if (!active) return { rectangles: [], labels: [], icons: [] };
      updateProperties();
      updateHeaderHits();
      return {
        rectangles: [], labels: [], icons: [],
        layers: [...uiLayers(layers.overlay), ...uiLayers(properties.overlay), ...uiLayers(arrangement.overlay), ...uiLayers(toolbar.overlay), ...uiLayers(zoomToolbar.overlay), ...properties.popupLayers],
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
        if (['pointerup', 'pointercancel', 'lostpointercapture'].includes(event.type)) pointerOwner = undefined;
        owner.handlePointer(event);
        if (event.type !== 'pointerup') return true;
        // A release over another panel should immediately adopt its hover/cursor.
      }
      const ordered = properties.hitPopup(pointFromEvent(event)) ? [properties, toolbar, zoomToolbar, arrangement, layers] : controls;
      for (const control of ordered) {
        if (!control.handlePointer(event)) continue;
        for (const other of controls) if (other !== control) other.clearHover();
        if (event.type === 'pointerdown') pointerOwner = { control, pointerId: event.pointerId };
        return true;
      }
      return wasCaptured;
    },
    handleUiWheel(event) {
      const point = pointFromEvent(event);
      // A captured UI press never moves the document camera. Pinch/modified
      // wheel over controls also stays local rather than zooming the browser.
      if (!pointerOwner && properties.hitPopup(point)) return properties.handleWheel(event);
      if (pointerOwner || toolbar.hit(point) || zoomToolbar.hit(point)
        || ((event.ctrlKey || event.metaKey) && layers.hit(point))) {
        event.preventDefault();
        return true;
      }
      if (properties.handleWheel(event) || arrangement.handleWheel(event) || layers.handleWheel(event)) return true;
      return false;
    },
    clearUiHover() { for (const control of controls) control.clearHover(); },
    update(scene, selectedIds, state, camera) {
      active = state.active !== false;
      if (!active) pointerOwner = undefined;
      const controlState = active ? state : {
        ...state, gesture: 'pan' as const, hasSelection: false, selectionCount: 0,
      };
      toolbarState = controlState;
      zoom = camera.zoom;
      toolbar.update(controlState, layers.isDragging);
      zoomToolbar.update(zoom, controlState.gesture !== null || layers.isDragging);
      layers.update(scene, selectedIds, controlState);
      arrangement.update(controlState);
      const selectedEntries = selectionRoots(scene, selectedIds);
      const nodes = selectedEntries.map(({ world }) => world);
      const liveIds = new Set(nodes.map((candidate) => candidate.id));
      const node = nodes.length === 1 ? nodes[0] : undefined;
      surface.dataset.selectedId = node?.id ?? '';
      surface.dataset.selectedIds = JSON.stringify(nodes.map((candidate) => candidate.id));
      surface.dataset.selectedCount = String(nodes.length);
      surface.dataset.gesture = state.gesture ?? '';
      surface.dataset.tool = state.tool;
      surface.dataset.cameraX = String(camera.x);
      surface.dataset.cameraY = String(camera.y);
      surface.dataset.zoom = String(camera.zoom);
      updateSnapGuides(state, camera);

      propertyTarget = nodes.length === 0 ? scene : node;
      const parentId = node ? selectedEntries[0].parentId : null;
      const parent = parentId ? findNode(scene, parentId) : undefined;
      propertyStack = parent?.type === 'frame' && parent.layout
        ? stackChildGeometry(selectedEntries[0].node, parent.layout) : undefined;
      propertyDisabled = !active || state.gesture !== null || (nodes.length > 0 && state.tool !== 'select');
      propertyEditId = state.propertyEditId;
      updateProperties();
      if (node?.type === 'text' && node.id === state.editingTextId) {
        const clips = selectedEntries[0].clipFrames;
        const source = selectedEntries[0].node;
        const paragraph = source.type === 'text' ? layoutOutlineText(source)?.paragraph : undefined;
        if (textInput) textInput.position(node, camera, clips, paragraph);
        else textInput = openTextInput(surface, node, camera, clips, actions.previewText, actions.endTextEdit, paragraph);
      } else if (textInput) {
        textInput.close();
        textInput = undefined;
      }
      selection.setAttribute('visibility', nodes.length ? 'visible' : 'hidden');
      for (const [id, outline] of nodeOutlines) {
        if (liveIds.has(id)) continue;
        outline.remove();
        nodeOutlines.delete(id);
      }
      for (const selected of nodes) {
        let outline = nodeOutlines.get(selected.id);
        if (!outline) {
          outline = svg('polygon', {
            'data-selection-node': selected.id,
            fill: 'none', stroke: 'var(--theme-accent, #1687ff)', 'stroke-width': '1',
            'vector-effect': 'non-scaling-stroke',
          });
          outlines.append(outline);
          nodeOutlines.set(selected.id, outline);
        }
        const corners = getRectCorners(selected);
        outline.setAttribute('points', CORNERS.map((corner) => {
          const point = worldToScreen(camera, corners[corner]);
          return `${point.x},${point.y}`;
        }).join(' '));
      }
      const sharedBounds = nodes.length > 1 ? getSelectionBounds(nodes) : undefined;
      sharedOutline.setAttribute('visibility', sharedBounds ? 'visible' : 'hidden');
      if (sharedBounds) positionRect(sharedOutline, sharedBounds, camera);
      marquee.setAttribute('visibility', state.marquee ? 'visible' : 'hidden');
      if (state.marquee) positionRect(marquee, state.marquee, camera);
      const showHandles = node && !textInput?.outline && state.tool === 'select' && state.gesture !== 'marquee'
        && !propertyStack?.fillDimension && !propertyStack?.stretchDimension;
      for (const handle of handles.values()) handle.setAttribute('visibility', showHandles ? 'visible' : 'hidden');
      if (!node) {
        delete surface.dataset.width;
        delete surface.dataset.height;
        delete surface.dataset.rotation;
        return;
      }

      const documentCorners = getRectCorners(node);
      const corners = {
        nw: worldToScreen(camera, documentCorners.nw),
        ne: worldToScreen(camera, documentCorners.ne),
        se: worldToScreen(camera, documentCorners.se),
        sw: worldToScreen(camera, documentCorners.sw),
      };
      for (const corner of CORNERS) move(handles.get(corner)!, corners[corner]);
      const edgeCenters = getRectEdgeCenters(node);
      for (const edge of EDGES) {
        const handle = handles.get(edge)!;
        move(handle, worldToScreen(camera, edgeCenters[edge]));
        // On small shapes, don't draw a midpoint control inside a corner's hit region.
        handle.setAttribute('visibility', showHandles
          && pickResizeEdge(node, edgeCenters[edge], camera.zoom) === edge ? 'visible' : 'hidden');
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
      arrangement.destroy();
      definitions.remove();
      selection.remove();
      marquee.remove();
      snapGuides.remove();
    },
  };
}
