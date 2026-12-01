import type { Point } from '../core/geometry';
import type { RectNode, Scene } from '../scene';
import type { UiLayer, UiOverlay } from '../ui';
import { renderPanel, UI_MUTED_COLOR } from '../ui/panel';
import { LIST_ROW_FONT, renderListRow } from '../ui/list-row';
import { clampScrollOffset, scrollOffsetFromThumb, scrollToReveal } from '../ui/scroll-container';
import { layerRowBounds, LAYER_ROW_HEIGHT, LAYER_ROW_STRIDE, layoutLayers, pickLayerRow, visibleLayerRange } from './layers-layout';
import { containsPoint } from './toolbar-layout';
import type { EditorActions, EditorViewState } from './view';

type Press = { pointerId: number; rowId?: string; thumbGrab?: number; toggle?: boolean };

function layerName(id: string): string {
  return id.replaceAll('-', ' ').replace(/^./, (letter) => letter.toUpperCase());
}

/** GPU visuals with a semantic button list for keyboard and assistive technology. */
export function createLayersPanel(surface: SVGSVGElement, actions: Pick<EditorActions, 'select'>) {
  const semanticList = document.querySelector<HTMLDivElement>('#editor-layers')!;
  const events = new AbortController();
  const buttons = new Map<string, HTMLButtonElement>();
  const measure = new OffscreenCanvas(1, 1).getContext('2d');
  if (!measure) throw new Error('Canvas2D is unavailable for measuring layer names.');
  measure.font = LIST_ROW_FONT;
  let nodes: readonly RectNode[] = [];
  let selectedIds: readonly string[] = [];
  let selected = new Set<string>();
  let state: EditorViewState = { canUndo: false, canRedo: false, hasSelection: false, selectionCount: 0, tool: 'select', gesture: null };
  let offset = 0;
  let hovered: string | undefined;
  let focused: string | undefined;
  let rovingId: string | undefined;
  let pressed: Press | undefined;
  let pointer: Point | undefined;

  function layout() {
    const result = layoutLayers(surface.clientWidth, surface.clientHeight, nodes.length, offset);
    offset = result.scroll.offset;
    return result;
  }

  function pointFromEvent(event: MouseEvent): Point {
    const bounds = surface.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) * surface.clientWidth / bounds.width,
      y: (event.clientY - bounds.top) * surface.clientHeight / bounds.height,
    };
  }

  function updateTabStops(): void {
    for (const [id, button] of buttons) button.tabIndex = id === rovingId ? 0 : -1;
  }

  function reveal(id: string): void {
    const index = nodes.findIndex((node) => node.id === id);
    if (index < 0) return;
    const { scroll } = layout();
    offset = clampScrollOffset(
      scrollToReveal(offset, index * LAYER_ROW_STRIDE, LAYER_ROW_HEIGHT, scroll.viewport.height),
      scroll.contentHeight, scroll.viewport.height,
    );
  }

  function release(): void {
    const previous = pressed;
    pressed = undefined;
    if (previous && surface.hasPointerCapture(previous.pointerId)) surface.releasePointerCapture(previous.pointerId);
  }

  function activate(id: string, toggle = false): void {
    if (state.gesture === null && buttons.has(id)) actions.select(id, toggle);
  }

  function createButton(node: RectNode): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.layerId = node.id;
    button.textContent = layerName(node.id);
    button.addEventListener('click', (event) => {
      const keepFocus = document.activeElement === button;
      activate(node.id, event.shiftKey);
      if (keepFocus) buttons.get(node.id)?.focus({ preventScroll: true });
    }, { signal: events.signal });
    button.addEventListener('focus', () => {
      focused = node.id;
      rovingId = node.id;
      updateTabStops();
      reveal(node.id);
    }, { signal: events.signal });
    button.addEventListener('blur', () => { if (focused === node.id) focused = undefined; }, { signal: events.signal });
    button.addEventListener('keydown', (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const index = nodes.findIndex((candidate) => candidate.id === node.id);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? nodes.length - 1
        : Math.max(0, Math.min(nodes.length - 1, index + (event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1)));
      buttons.get(nodes[next]?.id)?.focus({ preventScroll: true });
    }, { signal: events.signal });
    return button;
  }

  function updateHover(point: Point): void {
    const index = pickLayerRow(layout(), point);
    hovered = state.gesture === null && index !== undefined ? nodes[index]?.id : undefined;
  }

  function fitLabel(text: string, width: number): string {
    if (width <= 0) return '';
    if (measure!.measureText(text).width <= width) return text;
    const ellipsis = '…';
    if (measure!.measureText(ellipsis).width > width) return '';
    let end = text.length;
    while (end > 0 && measure!.measureText(text.slice(0, end) + ellipsis).width > width) end--;
    return text.slice(0, end) + ellipsis;
  }

  window.addEventListener('blur', () => {
    release();
    hovered = focused = undefined;
    pointer = undefined;
  }, { signal: events.signal });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && pressed) {
      event.preventDefault();
      release();
      hovered = undefined;
    }
  }, { signal: events.signal });

  return {
    update(scene: Scene, nextSelectedIds: readonly string[], nextState: EditorViewState): void {
      const selectionChanged = nextSelectedIds.length !== selectedIds.length || nextSelectedIds.some((id) => !selected.has(id));
      const addedId = [...nextSelectedIds].reverse().find((id) => !selected.has(id));
      const previousIds = nodes.map((node) => node.id).join('\0');
      const activeId = document.activeElement instanceof HTMLButtonElement && semanticList.contains(document.activeElement)
        ? document.activeElement.dataset.layerId : undefined;
      nodes = [...scene.children].reverse();
      selectedIds = [...nextSelectedIds];
      selected = new Set(selectedIds);
      const selectedId = addedId ?? selectedIds.at(-1);
      state = nextState;
      const ids = new Set(nodes.map((node) => node.id));
      for (const id of buttons.keys()) if (!ids.has(id)) buttons.delete(id);
      for (const node of nodes) if (!buttons.has(node.id)) buttons.set(node.id, createButton(node));
      const changedIds = nodes.map((node) => node.id).join('\0') !== previousIds;
      if (changedIds) semanticList.replaceChildren(...nodes.map((node) => buttons.get(node.id)!));
      if (!rovingId || !ids.has(rovingId) || selectionChanged) rovingId = selectedId ?? nodes[0]?.id;
      for (const [id, button] of buttons) {
        button.setAttribute('aria-pressed', String(selected.has(id)));
        button.disabled = state.gesture !== null;
      }
      updateTabStops();
      if (activeId && (changedIds || state.gesture !== null)) {
        if (state.gesture === null) (buttons.get(activeId) ?? buttons.get(rovingId ?? ''))?.focus({ preventScroll: true });
        else surface.focus({ preventScroll: true });
      }
      if (focused && !ids.has(focused)) focused = undefined;
      if (pressed && (state.gesture !== null || (pressed.rowId && !ids.has(pressed.rowId)))) release();
      layout();
      // History can change selection while a different row retains keyboard focus.
      // Keep that focus visible so the next key press has an on-screen target.
      if (focused) reveal(focused);
      else if (selectionChanged && selectedId) reveal(selectedId);
      if (pointer) updateHover(pointer);
    },
    hit(point: Point): boolean { return containsPoint(layout().panel, point); },
    clearHover(): void { hovered = undefined; pointer = undefined; },
    handlePointer(event: PointerEvent): boolean {
      if (pressed && event.pointerId !== pressed.pointerId) return true;
      const current = layout();
      const point = pointFromEvent(event);
      const inside = containsPoint(current.panel, point);
      pointer = inside || pressed ? point : undefined;
      updateHover(point);
      if (inside || pressed) surface.style.cursor = hovered ? 'pointer' : 'default';

      if (event.type === 'pointerdown') {
        if (!inside) return false;
        if (event.isPrimary && event.button === 0) {
          event.preventDefault();
          surface.focus({ preventScroll: true });
          pressed = { pointerId: event.pointerId, rowId: hovered, toggle: event.shiftKey };
          if (state.gesture === null && current.scroll.track && current.scroll.thumb && containsPoint(current.scroll.track, point)) {
            const onThumb = containsPoint({ ...current.scroll.thumb, x: current.scroll.track.x, width: current.scroll.track.width }, point);
            pressed.thumbGrab = onThumb ? point.y - current.scroll.thumb.y : current.scroll.thumb.height / 2;
            offset = scrollOffsetFromThumb(current.scroll, point.y - pressed.thumbGrab);
          }
          surface.setPointerCapture(event.pointerId);
        }
        return true;
      }
      if (event.type === 'pointermove' && pressed?.thumbGrab !== undefined) {
        offset = scrollOffsetFromThumb(current.scroll, point.y - pressed.thumbGrab);
        updateHover(point);
        return true;
      }
      if (event.type === 'pointerup' && pressed) {
        const id = pressed.rowId;
        const toggle = pressed.toggle;
        release();
        if (id && id === hovered) activate(id, toggle);
        return true;
      }
      if ((event.type === 'pointercancel' || event.type === 'lostpointercapture') && pressed) {
        release();
        hovered = undefined;
        return true;
      }
      return inside || pressed !== undefined;
    },
    handleWheel(event: WheelEvent): boolean {
      const point = pointFromEvent(event);
      const current = layout();
      if (!containsPoint(current.panel, point)) return false;
      event.preventDefault();
      if (state.gesture !== null) return true;
      release();
      const delta = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? LAYER_ROW_STRIDE
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? current.scroll.viewport.height : 1);
      offset = clampScrollOffset(offset + delta, current.scroll.contentHeight, current.scroll.viewport.height);
      pointer = point;
      updateHover(point);
      surface.style.cursor = hovered ? 'pointer' : 'default';
      return true;
    },
    get overlay(): UiOverlay {
      const current = layout();
      const panel = renderPanel('ui-layers-panel', current.panel, 'Layers');
      const rows: UiLayer = { rectangles: [], labels: [], icons: [], clip: { ...current.scroll.viewport, width: current.rowsWidth } };
      const rectangles: RectNode[] = [];
      const labels = [];
      const { first, end } = visibleLayerRange(current);
      for (let index = first; index < end; index++) {
        const node = nodes[index];
        const row = renderListRow(`ui-layer-${node.id}`, layerRowBounds(current, index), fitLabel(layerName(node.id), current.rowsWidth - 16), {
          selected: selected.has(node.id), hovered: node.id === hovered,
          pressed: node.id === pressed?.rowId && node.id === hovered,
          focused: node.id === focused, disabled: state.gesture !== null,
        });
        rectangles.push(...row.rectangles);
        labels.push(...row.labels);
      }
      if (nodes.length === 0) labels.push({
        text: 'No layers', font: LIST_ROW_FONT, x: current.scroll.viewport.x + 8,
        y: current.scroll.viewport.y + 21, color: UI_MUTED_COLOR,
      });
      rows.rectangles = rectangles;
      rows.labels = labels;
      const layers: UiLayer[] = [rows];
      if (current.scroll.thumb) layers.push({
        rectangles: [{
          type: 'rect', id: 'ui-layers-scrollbar', ...current.scroll.thumb, cornerRadius: 2,
          fill: { type: 'solid', color: { r: 1, g: 1, b: 1, a: pressed?.thumbGrab !== undefined ? 0.65 : 0.3 } },
        }],
        labels: [], icons: [], clip: current.scroll.viewport,
      });
      return { ...panel, layers };
    },
    destroy(): void {
      events.abort();
      release();
      semanticList.replaceChildren();
      buttons.clear();
    },
  };
}
