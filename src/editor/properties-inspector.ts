import type { Point, Rect } from '../core/geometry';
import type { RectNode } from '../scene';
import { uiLayers } from '../ui';
import type { UiLayer, UiOverlay } from '../ui';
import { createNumericField } from '../ui/numeric-field';
import { containsFieldPoint } from '../ui/numeric-field-layout';
import { renderPanel } from '../ui/panel';
import { clampScrollOffset, scrollOffsetFromThumb } from '../ui/scroll-container';
import { createPaintControls } from './paint-controls';
import { getRectProperty, MAX_PROPERTY_VALUE, parsePropertyValue, propertyMinimum, RECT_PROPERTIES } from './properties';
import type { RectProperty } from './properties';
import { layoutPropertiesPanel } from './properties-layout';
import type { EditorActions } from './view';

const LABELS: Record<RectProperty, string> = { x: 'X position', y: 'Y position', width: 'Width', height: 'Height', rotation: 'Rotation', cornerRadius: 'Radius' };
const FIELD_LABELS: Record<RectProperty, string> = { x: 'X', y: 'Y', width: 'W', height: 'H', rotation: '', cornerRadius: '' };

export function createPropertiesInspector(
  surface: SVGSVGElement,
  actions: Pick<EditorActions, 'beginPropertyEdit' | 'previewPropertyEdit' | 'endPropertyEdit' | 'beginAppearanceEdit' | 'previewAppearanceEdit'>,
  layerCount: () => number = () => 3,
) {
  let node: RectNode | undefined;
  let bounds: Rect = { x: 0, y: 0, width: 0, height: 0 };
  let disabled = true;
  let visible = true;
  let editId: number | undefined;
  let offset = 0;
  let scrollPress: { pointerId: number; grab?: number } | undefined;
  const events = new AbortController();
  const semanticPanel = document.querySelector<HTMLElement>('#editor-properties')!;
  const fields = new Map(RECT_PROPERTIES.map((property) => [property, createNumericField(surface, {
    id: `editor-property-${property}`,
    label: FIELD_LABELS[property],
    icon: property === 'rotation' ? 'rotation' : property === 'cornerRadius' ? 'corner-radius' : undefined,
    accessibleLabel: property === 'cornerRadius' ? 'Corner radius' : property === 'rotation' ? 'Rotation in degrees' : LABELS[property],
    suffix: property === 'rotation' ? '°' : undefined,
    minimum: propertyMinimum(property), maximum: MAX_PROPERTY_VALUE,
    parse: (text) => parsePropertyValue(text, property),
    begin: () => actions.beginPropertyEdit(property),
    preview: actions.previewPropertyEdit,
    end: actions.endPropertyEdit,
  })]));
  const paints = createPaintControls(surface, actions);

  function getLayout() {
    return layoutPropertiesPanel(surface.clientWidth, surface.clientHeight, offset, layerCount());
  }

  function refresh() {
    const current = getLayout();
    bounds = current.panel;
    offset = current.scroll.offset;
    const displayedNode = visible ? node : undefined;
    for (const layout of current.fields) {
      fields.get(layout.property)!.update(displayedNode ? getRectProperty(displayedNode, layout.property) : 0,
        layout, current.clip, disabled, displayedNode?.id);
    }
    paints.update(displayedNode, current.appearance, current.clip, current.panel, disabled, editId);
    return current;
  }

  function pointFromEvent(event: MouseEvent): Point {
    const rect = surface.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * surface.clientWidth / rect.width,
      y: (event.clientY - rect.top) * surface.clientHeight / rect.height };
  }

  function releaseScroll(): void {
    const previous = scrollPress;
    scrollPress = undefined;
    if (previous && surface.hasPointerCapture(previous.pointerId)) surface.releasePointerCapture(previous.pointerId);
  }
  window.addEventListener('blur', releaseScroll, { signal: events.signal });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && scrollPress) { event.preventDefault(); releaseScroll(); }
  }, { signal: events.signal });

  return {
    update(nextNode: RectNode | undefined, nextDisabled: boolean, nextEditId?: number, nextVisible = true): void {
      if (node?.id !== nextNode?.id) { offset = 0; releaseScroll(); }
      if (!nextVisible) releaseScroll();
      node = nextNode;
      visible = nextVisible;
      disabled = nextDisabled;
      editId = nextEditId;
      semanticPanel.hidden = !visible || !node;
      refresh();
    },
    hit(point: Point): boolean { return visible && node !== undefined && (containsFieldPoint(bounds, point) || paints.hitPopup(point)); },
    clearHover(): void { for (const field of fields.values()) field.clearHover(); paints.clearHover(); },
    handlePointer(event: PointerEvent): boolean {
      const point = pointFromEvent(event);
      if (scrollPress) {
        if (event.pointerId !== scrollPress.pointerId) return true;
        if (scrollPress.grab !== undefined && (event.type === 'pointermove' && (event.buttons & 1) || event.type === 'pointerup')) {
          const current = getLayout();
          offset = scrollOffsetFromThumb(current.scroll, point.y - scrollPress.grab);
          refresh();
        }
        if (['pointerup', 'pointercancel', 'lostpointercapture'].includes(event.type) || event.type === 'pointermove' && !(event.buttons & 1)) releaseScroll();
        return true;
      }
      if (paints.pointerId !== undefined || paints.hitPopup(point)) return paints.handlePointer(event);
      const owner = [...fields.values()].find((field) => field.pointerId !== undefined);
      if (owner) return owner.handlePointer(event);
      for (const field of fields.values()) {
        if (!field.handlePointer(event)) continue;
        for (const other of fields.values()) if (other !== field) other.clearHover();
        paints.clearHover();
        return true;
      }
      if (paints.handlePointer(event)) return true;
      const inside = node !== undefined && containsFieldPoint(bounds, point);
      if (inside) {
        surface.style.cursor = 'default';
        if (event.type === 'pointerdown' && event.isPrimary && event.button === 0) {
          event.preventDefault();
          surface.focus({ preventScroll: true });
          const { scroll } = getLayout();
          scrollPress = { pointerId: event.pointerId };
          if (scroll.track && scroll.thumb && containsFieldPoint(scroll.track, point)) {
            const onThumb = point.y >= scroll.thumb.y && point.y < scroll.thumb.y + scroll.thumb.height;
            scrollPress.grab = onThumb ? point.y - scroll.thumb.y : scroll.thumb.height / 2;
            offset = scrollOffsetFromThumb(scroll, point.y - scrollPress.grab);
            refresh();
          }
          surface.setPointerCapture(event.pointerId);
        }
      }
      return inside;
    },
    handleWheel(event: WheelEvent): boolean {
      const point = pointFromEvent(event);
      if (!node || !containsFieldPoint(bounds, point) && !paints.hitPopup(point)) return false;
      event.preventDefault();
      if (paints.hitPopup(point) || disabled || event.ctrlKey || event.metaKey) return true;
      paints.closePicker(true);
      const { scroll } = getLayout();
      const delta = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 40
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? scroll.viewport.height : 1);
      const nextOffset = clampScrollOffset(offset + delta, scroll.contentHeight, scroll.viewport.height);
      if (nextOffset !== offset) {
        // Finish the native draft before clipping can hide its field. Blur commits
        // valid text and restores invalid text through the existing input logic.
        const active = document.activeElement;
        if (active instanceof HTMLInputElement && active.classList.contains('gpu-number-input')) active.blur();
      }
      offset = nextOffset;
      refresh();
      return true;
    },
    get overlay(): UiOverlay {
      if (!visible || !node) return { rectangles: [], labels: [], icons: [] };
      const current = getLayout();
      const panel = renderPanel('ui-properties-panel', current.panel, 'Properties');
      const scrollbar: UiLayer = { rectangles: current.scroll.thumb ? [{ type: 'rect', id: 'ui-properties-scrollbar', ...current.scroll.thumb,
        cornerRadius: 2, fill: { type: 'solid', color: { r: 1, g: 1, b: 1, a: scrollPress?.grab !== undefined ? 0.65 : 0.3 } } }] : [], labels: [], icons: [] };
      return { ...panel, layers: [...[...fields.values()].flatMap((field) => uiLayers(field.overlay)), scrollbar, ...uiLayers(paints.overlay)] };
    },
    destroy(): void { events.abort(); releaseScroll(); paints.destroy(); for (const field of fields.values()) field.destroy(); },
  };
}
