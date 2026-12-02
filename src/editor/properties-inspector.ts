import type { Point, Rect } from '../core/geometry';
import { TEXT_SIZING_MODES } from '../scene';
import type { SceneNode, TextSizing } from '../scene';
import type { IconId } from '../icons';
import { uiLayers } from '../ui';
import type { UiLayer, UiOverlay } from '../ui';
import { createNumericField } from '../ui/numeric-field';
import { containsFieldPoint, fieldFitsClip } from '../ui/numeric-field-layout';
import { renderButton } from '../ui/button';
import { renderPanel } from '../ui/panel';
import { clampScrollOffset, scrollOffsetFromThumb } from '../ui/scroll-container';
import { createPaintControls } from './paint-controls';
import { createIconSelector } from './icon-selector';
import { getNodeProperty, MAX_PROPERTY_VALUE, parsePropertyValue, propertyMinimum, RECT_PROPERTIES } from './properties';
import type { NodeProperty } from './properties';
import { layoutPropertiesPanel } from './properties-layout';
import type { EditorActions } from './view';

const LABELS: Record<NodeProperty, string> = { x: 'X position', y: 'Y position', width: 'Width', height: 'Height', rotation: 'Rotation', cornerRadius: 'Radius', fontSize: 'Font size', lineHeight: 'Line height' };
const FIELD_LABELS: Record<NodeProperty, string> = { x: 'X', y: 'Y', width: 'W', height: 'H', rotation: '', cornerRadius: '', fontSize: '', lineHeight: '' };
const FIELD_ICONS: Partial<Record<NodeProperty, IconId>> = { rotation: 'rotation', cornerRadius: 'corner-radius', fontSize: 'text', lineHeight: 'line-height' };
const SIZING_LABELS: Record<TextSizing, string> = { 'auto-width': 'Auto width', 'auto-height': 'Auto height', fixed: 'Fixed size' };

export function createPropertiesInspector(
  surface: SVGSVGElement,
  actions: Pick<EditorActions, 'beginPropertyEdit' | 'previewPropertyEdit' | 'endPropertyEdit' | 'beginAppearanceEdit' | 'previewAppearanceEdit' | 'setTextSizing' | 'setIcon'>,
  layerCount: () => number = () => 3,
) {
  let node: SceneNode | undefined;
  let bounds: Rect = { x: 0, y: 0, width: 0, height: 0 };
  let disabled = true;
  let visible = true;
  let editId: number | undefined;
  let offset = 0;
  let panelPress: { pointerId: number; grab?: number; mode?: TextSizing } | undefined;
  let sizingRegions: { mode: TextSizing; bounds: Rect }[] = [];
  let hoveredMode: TextSizing | undefined;
  const events = new AbortController();
  const semanticPanel = document.querySelector<HTMLElement>('#editor-properties')!;
  const sizingGroup = document.createElement('div');
  sizingGroup.setAttribute('role', 'radiogroup');
  sizingGroup.setAttribute('aria-label', 'Text box sizing');
  semanticPanel.append(sizingGroup);
  const sizingInputs = new Map(TEXT_SIZING_MODES.map((mode) => {
    const input = document.createElement('input');
    input.id = `editor-text-sizing-${mode}`;
    input.type = 'radio';
    input.name = 'editor-text-sizing';
    input.setAttribute('aria-label', SIZING_LABELS[mode]);
    input.addEventListener('change', () => { if (input.checked) actions.setTextSizing(mode); }, { signal: events.signal });
    sizingGroup.append(input);
    return [mode, input] as const;
  }));
  const properties = [...RECT_PROPERTIES, 'fontSize', 'lineHeight'] as const;
  const fields = new Map(properties.map((property) => [property, createNumericField(surface, {
    id: `editor-property-${property}`,
    label: FIELD_LABELS[property],
    icon: FIELD_ICONS[property],
    accessibleLabel: property === 'cornerRadius' ? 'Corner radius' : property === 'rotation' ? 'Rotation in degrees' : LABELS[property],
    hint: property === 'lineHeight' ? 'Enter pixels or clear for Auto (120% of font size).' : undefined,
    suffix: property === 'rotation' ? '°' : property === 'lineHeight' ? ' px' : undefined,
    minimum: propertyMinimum(property), maximum: MAX_PROPERTY_VALUE,
    parse: (text) => parsePropertyValue(text, property),
    begin: () => actions.beginPropertyEdit(property),
    preview: actions.previewPropertyEdit,
    end: actions.endPropertyEdit,
  })]));
  const paints = createPaintControls(surface, actions);
  const iconSelector = createIconSelector(surface, actions.setIcon, () => paints.closePicker(true));

  function getLayout() {
    return layoutPropertiesPanel(surface.clientWidth, surface.clientHeight, offset, layerCount(), node?.type);
  }

  function refresh() {
    const current = getLayout();
    bounds = current.panel;
    offset = current.scroll.offset;
    const displayedNode = visible ? node : undefined;
    const icon = displayedNode?.type === 'icon' ? displayedNode.iconId : undefined;
    const selectorBounds = icon && current.iconSelector && fieldFitsClip(current.iconSelector, current.clip) ? current.iconSelector : undefined;
    iconSelector.update(icon, selectorBounds, disabled, displayedNode?.id);
    sizingRegions = displayedNode?.type === 'text' ? current.sizing.filter(({ bounds }) => fieldFitsClip(bounds, current.clip)) : [];
    sizingGroup.hidden = sizingRegions.length === 0;
    for (const [mode, input] of sizingInputs) {
      input.hidden = !sizingRegions.some((region) => region.mode === mode);
      input.disabled = input.hidden || disabled;
      input.checked = displayedNode?.type === 'text' && (displayedNode.sizing ?? 'auto-width') === mode;
    }
    for (const [property, field] of fields) {
      const layout = current.fields.find((candidate) => candidate.property === property);
      const automatic = property === 'lineHeight' && displayedNode?.type === 'text' && displayedNode.lineHeight === undefined;
      field.update(displayedNode && layout ? getNodeProperty(displayedNode, property) : 0,
        layout, current.clip, disabled, displayedNode?.id, automatic ? 'Auto' : undefined);
    }
    paints.update(displayedNode?.type === 'frame' ? undefined : displayedNode, current.appearance, current.clip, current.panel, disabled, editId);
    return current;
  }

  function pointFromEvent(event: MouseEvent): Point {
    const rect = surface.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * surface.clientWidth / rect.width,
      y: (event.clientY - rect.top) * surface.clientHeight / rect.height };
  }

  function releasePress(): void {
    const previous = panelPress;
    panelPress = undefined;
    if (previous && surface.hasPointerCapture(previous.pointerId)) surface.releasePointerCapture(previous.pointerId);
  }
  window.addEventListener('blur', releasePress, { signal: events.signal });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && panelPress) { event.preventDefault(); releasePress(); }
  }, { signal: events.signal });

  return {
    update(nextNode: SceneNode | undefined, nextDisabled: boolean, nextEditId?: number, nextVisible = true): void {
      if (node?.id !== nextNode?.id) { offset = 0; hoveredMode = undefined; releasePress(); }
      if (!nextVisible || nextDisabled) releasePress();
      node = nextNode;
      visible = nextVisible;
      disabled = nextDisabled;
      editId = nextEditId;
      semanticPanel.hidden = !visible || !node;
      refresh();
    },
    hit(point: Point): boolean { return visible && node !== undefined && (containsFieldPoint(bounds, point) || paints.hitPopup(point) || iconSelector.hitPopup(point)); },
    hitPopup: (point: Point) => iconSelector.hitPopup(point),
    get popupLayers(): UiLayer[] { return iconSelector.popupLayers; },
    clearHover(): void { hoveredMode = undefined; for (const field of fields.values()) field.clearHover(); paints.clearHover(); iconSelector.clearHover(); },
    handlePointer(event: PointerEvent): boolean {
      const point = pointFromEvent(event);
      if (iconSelector.pointerId !== undefined || iconSelector.hitPopup(point)) return iconSelector.handlePointer(event);
      hoveredMode = sizingRegions.find(({ bounds }) => containsFieldPoint(bounds, point))?.mode;
      if (panelPress) {
        if (event.pointerId !== panelPress.pointerId) return true;
        const activate = event.type === 'pointerup' && !disabled && panelPress.mode === hoveredMode ? hoveredMode : undefined;
        if (panelPress.grab !== undefined && (event.type === 'pointermove' && (event.buttons & 1) || event.type === 'pointerup')) {
          const current = getLayout();
          offset = scrollOffsetFromThumb(current.scroll, point.y - panelPress.grab);
          refresh();
        }
        if (['pointerup', 'pointercancel', 'lostpointercapture'].includes(event.type) || event.type === 'pointermove' && !(event.buttons & 1)) releasePress();
        if (activate) actions.setTextSizing(activate);
        return true;
      }
      if (paints.pointerId !== undefined || paints.hitPopup(point)) return paints.handlePointer(event);
      const owner = [...fields.values()].find((field) => field.pointerId !== undefined);
      if (owner) return owner.handlePointer(event);
      if (iconSelector.handlePointer(event)) return true;
      for (const field of fields.values()) {
        if (!field.handlePointer(event)) continue;
        for (const other of fields.values()) if (other !== field) other.clearHover();
        paints.clearHover();
        return true;
      }
      if (paints.handlePointer(event)) { if (paints.popupOpen) iconSelector.close(); return true; }
      const inside = node !== undefined && containsFieldPoint(bounds, point);
      if (inside) {
        surface.style.cursor = hoveredMode && !disabled ? 'pointer' : 'default';
        if (event.type === 'pointerdown' && event.isPrimary && event.button === 0) {
          event.preventDefault();
          surface.focus({ preventScroll: true });
          const { scroll } = getLayout();
          panelPress = { pointerId: event.pointerId, mode: disabled ? undefined : hoveredMode };
          if (scroll.track && scroll.thumb && containsFieldPoint(scroll.track, point)) {
            const onThumb = point.y >= scroll.thumb.y && point.y < scroll.thumb.y + scroll.thumb.height;
            panelPress.grab = onThumb ? point.y - scroll.thumb.y : scroll.thumb.height / 2;
            offset = scrollOffsetFromThumb(scroll, point.y - panelPress.grab);
            refresh();
          }
          surface.setPointerCapture(event.pointerId);
        }
      }
      return inside;
    },
    handleWheel(event: WheelEvent): boolean {
      if (iconSelector.handleWheel(event)) return true;
      const point = pointFromEvent(event);
      if (!node || !containsFieldPoint(bounds, point) && !paints.hitPopup(point)) return false;
      event.preventDefault();
      if (paints.hitPopup(point) || disabled || event.ctrlKey || event.metaKey) return true;
      paints.closePicker(true);
      iconSelector.close();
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
        cornerRadius: 2, fill: { type: 'solid', color: { r: 1, g: 1, b: 1, a: panelPress?.grab !== undefined ? 0.65 : 0.3 } } }] : [], labels: [], icons: [] };
      const sizing = sizingRegions.map(({ mode, bounds }) => renderButton({
        id: `ui-text-sizing-${mode}`, text: SIZING_LABELS[mode], bounds, cornerRadius: 4,
      }, { selected: node?.type === 'text' && (node.sizing ?? 'auto-width') === mode, hovered: hoveredMode === mode,
        pressed: panelPress?.mode === mode, focused: document.activeElement === sizingInputs.get(mode), disabled }));
      return { ...panel, layers: [...iconSelector.layers, ...[...fields.values()].flatMap((field) => uiLayers(field.overlay)), ...sizing, scrollbar, ...uiLayers(paints.overlay)] };
    },
    destroy(): void { events.abort(); releasePress(); sizingGroup.remove(); iconSelector.destroy(); paints.destroy(); for (const field of fields.values()) field.destroy(); },
  };
}
