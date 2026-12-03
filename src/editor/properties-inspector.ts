import type { Point, Rect } from '../core/geometry';
import type { Motion } from '../core/motion';
import { fontFamilyOptions, resolveFontFamily } from '../font';
import { TEXT_SIZING_MODES } from '../scene';
import type { Scene, SceneNode, TextSizing } from '../scene';
import type { IconId } from '../icons';
import { clipUiLayers, uiLayers } from '../ui';
import type { UiLayer, UiOverlay } from '../ui';
import { createNumericField } from '../ui/numeric-field';
import { createSelect } from '../ui/select';
import { containsFieldPoint, fieldFitsClip } from '../ui/numeric-field-layout';
import { renderButton } from '../ui/button';
import { createInteractionFills } from '../ui/interaction-fill.ts';
import { createAccordion } from '../ui/accordion';
import { ACCORDION_CONTENT_RADIUS } from '../ui/accordion-layout';
import { inspectorLabelStyle } from '../ui/typography';
import { clampScrollOffset, scrollOffsetFromThumb, scrollToReveal } from '../ui/scroll-container';
import { createPaintControls } from './paint-controls';
import { createIconSelector } from './icon-selector';
import { getNodeProperty, parsePropertyValue, propertyMaximum, propertyMinimum, RECT_PROPERTIES } from './properties';
import type { NodeProperty } from './properties';
import { layoutPropertiesPanel } from './properties-layout';
import { layoutEditorPanelBody } from './panel-layout';
import type { EditorActions } from './view';

const LABELS: Record<NodeProperty, string> = { x: 'X position', y: 'Y position', width: 'Width', height: 'Height', rotation: 'Rotation', cornerRadius: 'Radius', fontWeight: 'Font weight', fontSize: 'Font size', lineHeight: 'Line height' };
const FIELD_LABELS: Record<NodeProperty, string> = { x: 'X', y: 'Y', width: 'W', height: 'H', rotation: '', cornerRadius: '', fontWeight: 'Weight', fontSize: '', lineHeight: '' };
const FIELD_ICONS: Partial<Record<NodeProperty, IconId>> = { rotation: 'rotation', cornerRadius: 'corner-radius', fontSize: 'text', lineHeight: 'line-height' };
const SIZING_LABELS: Record<TextSizing, string> = { 'auto-width': 'Auto width', 'auto-height': 'Auto height', fixed: 'Fixed size' };

export function createPropertiesInspector(
  surface: SVGSVGElement,
  actions: Pick<EditorActions, 'beginPropertyEdit' | 'previewPropertyEdit' | 'endPropertyEdit' | 'beginAppearanceEdit' | 'previewAppearanceEdit'
    | 'beginBackgroundEdit' | 'previewBackgroundEdit' | 'setTextSizing' | 'setIcon' | 'setFontFamily'>,
  layerCount: () => number = () => 3,
  layersExpansion: () => number | boolean = () => 1,
  motion?: Motion,
) {
  let target: Scene | SceneNode | undefined;
  let node: SceneNode | undefined;
  let bounds: Rect = { x: 0, y: 0, width: 0, height: 0 };
  let disabled = true;
  let editId: number | undefined;
  let offset = 0;
  let panelPress: { pointerId: number; grab?: number; mode?: TextSizing } | undefined;
  let sizingRegions: { mode: TextSizing; bounds: Rect }[] = [];
  let selectorVisible = false;
  let hoveredMode: TextSizing | undefined;
  const fills = createInteractionFills(motion);
  const events = new AbortController();
  const semanticPanel = document.querySelector<HTMLElement>('#editor-properties')!;
  const accordion = createAccordion(semanticPanel, {
    id: 'editor-properties-trigger', label: 'Properties', icon: 'sliders-horizontal', labelStyle: inspectorLabelStyle, initiallyExpanded: true, motion,
    viewportWidth: () => surface.clientWidth,
    surfaceId: 'ui-properties-panel', shadow: 'panel',
    onChange(expanded) {
      if (!expanded) {
        hoveredMode = undefined;
        releasePress();
        for (const field of fields.values()) field.finish(true);
        paints.finish();
        selector.close();
      }
      refresh();
    },
  });
  const iconSelector = createIconSelector(surface, actions.setIcon, () => paints.closePicker(true), accordion.content, motion);
  const fontGroup = document.createElement('div');
  const fontSelector = createSelect(surface, {
    id: 'editor-property-fontFamily', label: 'Font family', options: fontFamilyOptions,
    cornerRadius: ACCORDION_CONTENT_RADIUS,
    labelStyle: inspectorLabelStyle, semanticParent: fontGroup, motion, onChange: actions.setFontFamily,
    onOpen: () => paints.closePicker(true),
  });
  let selector: typeof iconSelector | typeof fontSelector = iconSelector;
  for (const control of [iconSelector, fontSelector]) control.trigger.addEventListener('focus', () => {
    const row = control.fieldBounds;
    if (row) reveal(row);
  }, { signal: events.signal });
  const sizingGroup = document.createElement('div');
  sizingGroup.className = 'visually-hidden';
  sizingGroup.setAttribute('role', 'radiogroup');
  sizingGroup.setAttribute('aria-label', 'Text box sizing');
  const sizingInputs = new Map(TEXT_SIZING_MODES.map((mode) => {
    const input = document.createElement('input');
    input.id = `editor-text-sizing-${mode}`;
    input.type = 'radio';
    input.name = 'editor-text-sizing';
    input.setAttribute('aria-label', SIZING_LABELS[mode]);
    input.addEventListener('focus', () => {
      const row = getLayout().sizing.find((region) => region.mode === mode);
      if (row) reveal(row.bounds);
    }, { signal: events.signal });
    input.addEventListener('change', () => { if (input.checked && !input.disabled) actions.setTextSizing(mode); }, { signal: events.signal });
    sizingGroup.append(input);
    return [mode, input] as const;
  }));
  const selectedFamily = () => resolveFontFamily(node?.type === 'text' ? node.fontFamily : undefined);
  const properties = [...RECT_PROPERTIES, 'fontWeight', 'fontSize', 'lineHeight'] as const;
  const fields = new Map(properties.map((property) => {
    // Keep keyboard traversal in the same order as the geometry rows.
    if (property === 'rotation') accordion.content.append(sizingGroup);
    if (property === 'fontWeight') accordion.content.append(fontGroup);
    return [property, createNumericField(surface, {
      id: `editor-property-${property}`, motion,
      cornerRadius: ACCORDION_CONTENT_RADIUS,
      semanticParent: accordion.content, revealOnFocus: reveal,
      label: FIELD_LABELS[property],
      icon: FIELD_ICONS[property],
      accessibleLabel: property === 'cornerRadius' ? 'Corner radius' : property === 'rotation' ? 'Rotation in degrees' : LABELS[property],
      hint: property === 'lineHeight' ? 'Enter pixels or clear for Auto (120% of font size).' : undefined,
      suffix: property === 'rotation' ? '°' : property === 'lineHeight' ? ' px' : undefined,
      get minimum() { return propertyMinimum(property, selectedFamily()); },
      get maximum() { return propertyMaximum(property, selectedFamily()); },
      format: property === 'fontWeight' ? String : undefined,
      parse: (text) => parsePropertyValue(text, property, selectedFamily()),
      begin: () => actions.beginPropertyEdit(property),
      preview: actions.previewPropertyEdit,
      end: actions.endPropertyEdit,
    })] as const;
  }));
  const paints = createPaintControls(surface, actions, accordion.content, motion, reveal);

  let currentLayout: ReturnType<typeof layoutPropertiesPanel>;
  function getLayout() {
    return layoutPropertiesPanel(surface.clientWidth, surface.clientHeight, offset, layerCount(), node?.type ?? 'canvas',
      !!target && accordion.expanded, layersExpansion(), target ? accordion.expansion : 0);
  }

  function reveal(row: Rect): void {
    const { scroll } = getLayout();
    const { viewport } = scroll;
    const top = row.y - viewport.y + scroll.offset;
    const margin = Math.max(0, Math.min(4, (viewport.height - row.height) / 2));
    const next = clampScrollOffset(scrollToReveal(scroll.offset, top - margin, row.height + 2 * margin, viewport.height),
      scroll.contentHeight, viewport.height);
    if (next !== scroll.offset) {
      offset = next;
      refresh();
    }
  }

  function refresh() {
    const current = currentLayout = getLayout();
    const fieldClip = { ...current.clip, width: current.scroll.viewport.width };
    bounds = current.panel;
    accordion.update(target ? current.header : undefined, undefined, undefined, current.panel);
    const showContent = !!target && (accordion.expanded || accordion.expansion > 0);
    const displayedNode = showContent ? node : undefined;
    if (showContent) offset = current.scroll.offset;
    const icon = displayedNode?.type === 'icon' ? displayedNode.iconId : undefined;
    const family = displayedNode?.type === 'text' ? selectedFamily() : undefined;
    selector = family ? fontSelector : iconSelector;
    const row = family ? current.fontSelector : current.iconSelector;
    const selectorBounds = row && row.width > 0 && row.height <= current.clip.height ? row : undefined;
    selectorVisible = !!selectorBounds && fieldFitsClip(selectorBounds, current.clip);
    if (!selectorVisible && selector.isOpen) selector.close();
    iconSelector.update(icon, icon ? selectorBounds : undefined, disabled, displayedNode?.id);
    fontSelector.update(family, family ? selectorBounds : undefined, disabled, displayedNode?.id);
    sizingRegions = displayedNode?.type === 'text' ? current.sizing.filter(({ bounds }) => fieldFitsClip(bounds, current.clip)) : [];
    sizingGroup.hidden = displayedNode?.type !== 'text';
    for (const [mode, input] of sizingInputs) {
      input.hidden = !current.sizing.some((region) => region.mode === mode && region.bounds.width > 0 && region.bounds.height <= current.clip.height);
      if (input.hidden) fills.clear(`ui-text-sizing-${mode}`);
      input.disabled = input.hidden || disabled;
      input.checked = displayedNode?.type === 'text' && (displayedNode.sizing ?? 'auto-width') === mode;
    }
    for (const [property, field] of fields) {
      const layout = current.fields.find((candidate) => candidate.property === property);
      const automatic = property === 'lineHeight' && displayedNode?.type === 'text' && displayedNode.lineHeight === undefined;
      field.update(displayedNode && layout ? getNodeProperty(displayedNode, property) : 0,
        layout, fieldClip, disabled || !displayedNode, displayedNode?.id, automatic ? 'Auto' : undefined);
    }
    paints.update(showContent && node?.type !== 'frame' ? target : undefined, current.appearance, current.clip, current.panel, disabled, editId);
    return current;
  }

  function clearFieldHover(except?: ReturnType<typeof createNumericField>): void {
    for (const field of fields.values()) if (field !== except) field.clearHover();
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
    trigger: accordion.trigger,
    get popupBounds() { return selector.popupBounds ?? paints.popupBounds; },
    update(nextTarget: Scene | SceneNode | undefined, nextDisabled: boolean, nextEditId?: number): void {
      const nextNode = nextTarget && 'type' in nextTarget ? nextTarget : undefined;
      if (node?.id !== nextNode?.id) { offset = 0; hoveredMode = undefined; releasePress(); }
      if (!nextTarget || nextDisabled) releasePress();
      target = nextTarget;
      node = nextNode;
      disabled = nextDisabled;
      editId = nextEditId;
      semanticPanel.hidden = !target;
      refresh();
    },
    hit(point: Point): boolean { return !!target && (containsFieldPoint(bounds, point) || paints.hitPopup(point) || selector.hitPopup(point)); },
    hitPopup: (point: Point) => selector.hitPopup(point) || paints.hitPopup(point),
    get popupLayers(): readonly UiLayer[] { return selector.isOpen ? selector.popupLayers : paints.popupLayers; },
    clearHover(): void { hoveredMode = undefined; clearFieldHover(); paints.clearHover(); selector.clearHover(); },
    handlePointer(event: PointerEvent): boolean {
      const point = pointFromEvent(event);
      if (!target) return false;
      if (!accordion.expanded) return containsFieldPoint(bounds, point);
      if (selector.pointerId !== undefined || selector.hitPopup(point)) {
        hoveredMode = undefined;
        clearFieldHover();
        paints.clearHover();
        return selector.handlePointer(event);
      }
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
      if (paints.pointerId !== undefined || paints.hitPopup(point)) {
        hoveredMode = undefined;
        clearFieldHover();
        selector.clearHover();
        return paints.handlePointer(event);
      }
      const owner = [...fields.values()].find((field) => field.pointerId !== undefined);
      if (owner) return owner.handlePointer(event);
      if (accordion.expansion < 1 && !containsFieldPoint(layoutEditorPanelBody(bounds), point)) {
        hoveredMode = undefined;
        clearFieldHover();
        paints.clearHover();
        selector.clearHover();
        return containsFieldPoint(bounds, point);
      }
      if (selectorVisible && selector.handlePointer(event)) {
        clearFieldHover();
        paints.clearHover();
        return true;
      }
      for (const field of fields.values()) {
        if (!field.handlePointer(event)) continue;
        clearFieldHover(field);
        paints.clearHover();
        return true;
      }
      if (paints.handlePointer(event)) { if (paints.popupOpen) selector.close(); return true; }
      const inside = containsFieldPoint(bounds, point);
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
      if (selector.handleWheel(event)) return true;
      const point = pointFromEvent(event);
      if (!target || !containsFieldPoint(bounds, point) && !paints.hitPopup(point)) return false;
      event.preventDefault();
      if (!accordion.expanded || paints.hitPopup(point) || disabled || event.ctrlKey || event.metaKey) return true;
      paints.closePicker(true);
      selector.close();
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
      if (!target) return { rectangles: [], labels: [], icons: [] };
      const current = currentLayout;
      const panel = accordion.layer;
      if (accordion.expansion === 0) return panel;
      const scrollbar: UiLayer = { rectangles: current.scroll.thumb ? [{ type: 'rect', id: 'ui-properties-scrollbar', ...current.scroll.thumb,
        cornerRadius: 2, fill: { type: 'solid', color: { r: 1, g: 1, b: 1, a: panelPress?.grab !== undefined ? 0.65 : 0.3 } } }] : [], labels: [], icons: [] };
      const sizing = sizingRegions.map(({ mode, bounds }) => {
        const input = sizingInputs.get(mode)!;
        const button = renderButton({
          id: `ui-text-sizing-${mode}`, text: SIZING_LABELS[mode], labelStyle: inspectorLabelStyle, bounds,
          cornerRadius: ACCORDION_CONTENT_RADIUS, motion: fills,
        }, { selected: node?.type === 'text' && (node.sizing ?? 'auto-width') === mode, hovered: hoveredMode === mode,
          pressed: panelPress?.mode === mode || input.matches(':active'), focused: input.matches(':focus-visible'), disabled });
        return { ...button, clip: current.clip };
      });
      const selectorLayers = selectorVisible ? selector.fieldLayers({}, current.clip) : [];
      const body = [...selectorLayers, ...[...fields.values()].flatMap((field) => uiLayers(field.overlay)), ...sizing, scrollbar, ...uiLayers(paints.overlay)];
      if (accordion.expanded && accordion.expansion === 1) return { ...panel, layers: body };
      const reveal = layoutEditorPanelBody(bounds);
      return { ...panel, layers: clipUiLayers(body, reveal, accordion.expanded) };
    },
    destroy(): void {
      fills.clear();
      events.abort(); releasePress(); iconSelector.destroy(); fontSelector.destroy(); paints.destroy();
      for (const field of fields.values()) field.destroy();
      accordion.destroy();
    },
  };
}
