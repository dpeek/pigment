import type { Color } from '../core/color';
import type { Point, Rect } from '../core/geometry';
import type { Paint } from '../core/paint';
import type { RectNode } from '../scene';
import { uiLayers } from '../ui';
import type { TextLabel, UiOverlay } from '../ui';
import { createNumericField } from '../ui/numeric-field';
import { containsFieldPoint, fieldFitsClip } from '../ui/numeric-field-layout';
import { createPaintPicker } from '../ui/color-picker';
import { getPaint, getPaintColor, getPaintOpacity, isPaintEnabled } from './appearance';
import type { AppearanceChange, PaintTarget } from './appearance';
import type { PaintControlsLayout } from './properties-layout';
import { parsePropertyValue } from './properties';
import type { EditorActions } from './view';
import { themeColor } from '../theme.ts';

type Actions = Pick<EditorActions, 'beginAppearanceEdit' | 'previewAppearanceEdit' | 'endPropertyEdit'>;
type Button = { id: string; target: PaintTarget; kind: 'toggle' | 'paint'; bounds: Rect; visible: boolean; disabled: boolean; label: string };
type Popup = { target: PaintTarget; nodeId: string; sessionId: number; buttonId: string };
const WHITE = themeColor('text');
const BLUE = themeColor('accent');
const FIELD = themeColor('field-background');
const BORDER = themeColor('border');
const FONT = '13px system-ui, sans-serif';
const EMPTY: Rect = { x: 0, y: 0, width: 0, height: 0 };

/** Paint swatches and numeric fields share one document edit for each interaction. */
export function createPaintControls(surface: SVGSVGElement, actions: Actions) {
  const events = new AbortController();
  const semantics = document.createElement('div');
  semantics.className = 'visually-hidden';
  semantics.setAttribute('role', 'group');
  semantics.setAttribute('aria-label', 'Fill and stroke');
  document.body.append(semantics);
  const semanticButtons = new Map<string, HTMLButtonElement>();
  let node: RectNode | undefined;
  let bounds = EMPTY;
  let layout: PaintControlsLayout | undefined;
  let clip = EMPTY;
  let panel = EMPTY;
  let disabled = true;
  let buttons: Button[] = [];
  let hovered: string | undefined;
  let focused: string | undefined;
  let pressed: { pointerId: number; id: string } | undefined;
  let popup: Popup | undefined;

  function closePicker(commit: boolean, focus = false): void {
    const previous = popup;
    popup = undefined;
    picker.close();
    if (!previous) return;
    actions.endPropertyEdit(commit);
    if (focus) semanticButtons.get(previous.buttonId)?.focus({ preventScroll: true });
  }

  let pickerPaint: Paint = { type: 'solid', color: { ...BLUE } };
  const picker = createPaintPicker(surface, {
    change(change) {
      const target = popup?.target;
      if (!target || !node) return pickerPaint;
      actions.previewAppearanceEdit({ ...change, target });
      // Publishing an edit synchronously refreshes node and the inspector swatch.
      pickerPaint = getPaint(node, target) ?? pickerPaint;
      return pickerPaint;
    },
    close: (commit) => closePicker(commit, true),
  });

  function edit(change: AppearanceChange): void {
    closePicker(true);
    if (actions.beginAppearanceEdit() === null) return;
    actions.previewAppearanceEdit(change);
    actions.endPropertyEdit(true);
  }

  function pickerAnchor(button: Button): Rect {
    return { x: panel.x, y: button.bounds.y, width: panel.width, height: button.bounds.height };
  }

  function activate(button: Button): void {
    if (!node || button.disabled || !button.visible) return;
    if (button.kind === 'toggle') {
      edit({ kind: 'enabled', target: button.target, enabled: !isPaintEnabled(node, button.target) });
      return;
    }
    if (popup?.buttonId === button.id) { closePicker(true); return; }
    closePicker(true);
    const sessionId = actions.beginAppearanceEdit();
    if (sessionId === null) return;
    popup = { target: button.target, nodeId: node.id, sessionId, buttonId: button.id };
    const target = button.target === 'fill' ? 'Fill' : 'Stroke';
    pickerPaint = getPaint(node, button.target)!;
    picker.open(pickerPaint, pickerAnchor(button), target);
  }

  for (const target of ['fill', 'stroke'] as const) {
    for (const name of ['toggle', 'paint']) {
      const id = `editor-${target}-${name}`;
      const element = document.createElement('button');
      element.id = id;
      element.type = 'button';
      element.addEventListener('click', () => {
        const button = buttons.find((candidate) => candidate.id === id);
        if (button) activate(button);
      }, { signal: events.signal });
      element.addEventListener('focus', () => { focused = id; }, { signal: events.signal });
      element.addEventListener('blur', () => { if (focused === id) focused = undefined; }, { signal: events.signal });
      semantics.append(element);
      semanticButtons.set(id, element);
    }
  }

  const numericSpecs = [
    { id: 'fill-opacity', label: '%', accessible: 'Fill opacity', target: 'fill' as const, maximum: 100 },
    { id: 'stroke-opacity', label: '%', accessible: 'Stroke opacity', target: 'stroke' as const, maximum: 100 },
    { id: 'stroke-width', label: '', icon: 'stroke-width' as const, accessible: 'Stroke width', target: 'stroke' as const, maximum: 1_000_000 },
  ];
  const fields = numericSpecs.map((spec) => createNumericField(surface, {
    id: `editor-${spec.id}`, label: spec.label, icon: spec.icon, accessibleLabel: spec.accessible,
    minimum: 0, maximum: spec.maximum,
    parse(text) {
      const value = parsePropertyValue(text, 'cornerRadius');
      return value !== null && value <= spec.maximum ? value : null;
    },
    begin() { closePicker(true); return actions.beginAppearanceEdit() !== null; },
    preview(value) {
      actions.previewAppearanceEdit(spec.id === 'stroke-width'
        ? { kind: 'strokeWidth', width: value } : { kind: 'opacity', target: spec.target, opacity: value });
    },
    end: actions.endPropertyEdit,
  }));

  function pointFromEvent(event: MouseEvent): Point {
    const rect = surface.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * surface.clientWidth / rect.width,
      y: (event.clientY - rect.top) * surface.clientHeight / rect.height };
  }

  function release(): void {
    const previous = pressed;
    pressed = undefined;
    if (previous && surface.hasPointerCapture(previous.pointerId)) surface.releasePointerCapture(previous.pointerId);
  }

  window.addEventListener('pointerdown', (event) => {
    if (!popup) return;
    if (event.target instanceof Element && event.target.closest('[data-color-picker]')) return;
    const point = pointFromEvent(event);
    const opener = buttons.find((button) => button.id === popup?.buttonId);
    if (!picker.hit(point) && !(opener && containsFieldPoint(opener.bounds, point))) closePicker(true);
  }, { signal: events.signal, capture: true });
  window.addEventListener('blur', release, { signal: events.signal });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && pressed) { event.preventDefault(); release(); hovered = undefined; }
  }, { signal: events.signal });

  return {
    get pointerId() { return picker.pointerId ?? pressed?.pointerId ?? fields.find((field) => field.pointerId !== undefined)?.pointerId; },
    get popupOpen() { return picker.isOpen; },
    hitPopup: (point: Point) => picker.hit(point),
    closePicker,
    update(nextNode: RectNode | undefined, nextLayout: PaintControlsLayout, nextClip: Rect, nextPanel: Rect, nextDisabled: boolean, editId?: number): void {
      if (popup && (!nextNode || nextNode.id !== popup.nodeId || nextDisabled || editId !== popup.sessionId)) {
        popup = undefined;
        picker.close();
      }
      if (node?.id !== nextNode?.id || nextDisabled) release();
      node = nextNode;
      layout = nextLayout;
      bounds = layout.bounds;
      clip = nextClip;
      panel = nextPanel;
      disabled = nextDisabled;
      semantics.hidden = !node;
      buttons = [];
      for (const target of ['fill', 'stroke'] as const) {
        const section = layout.sections[target];
        const enabled = !!node && isPaintEnabled(node, target);
        const title = target === 'fill' ? 'Fill' : 'Stroke';
        const toggleBounds = section.toggle;
        buttons.push({ id: `editor-${target}-toggle`, target, kind: 'toggle', bounds: toggleBounds,
          visible: !!node && fieldFitsClip(toggleBounds, clip), disabled,
          label: `${enabled ? 'Disable' : 'Enable'} ${target}` });
        const gradient = node && getPaint(node, target)?.type === 'linear-gradient';
        buttons.push({ id: `editor-${target}-paint`, target, kind: 'paint', bounds: section.input,
          visible: !!node && section.input.width >= 40 && fieldFitsClip(section.input, clip),
          disabled: disabled || !enabled, label: `${title} paint, ${gradient ? 'linear gradient' : 'solid'}` });
      }
      for (const button of buttons) {
        const element = semanticButtons.get(button.id)!;
        element.hidden = !button.visible;
        element.disabled = button.disabled;
        element.textContent = button.label;
        if (button.kind === 'toggle') element.setAttribute('aria-pressed', String(!!node && isPaintEnabled(node, button.target)));
        else {
          element.setAttribute('aria-haspopup', 'dialog');
          element.setAttribute('aria-expanded', String(popup?.buttonId === button.id));
        }
      }
      fields.forEach((field, index) => {
        const spec = numericSpecs[index];
        const section = layout!.sections[spec.target];
        const fieldLayout = spec.id === 'stroke-width' ? section.strokeWidth! : section.opacity;
        const value = !node ? 0 : index === 2 ? node.stroke?.width ?? 2 : getPaintOpacity(node, spec.target);
        field.update(value, fieldLayout, clip,
          disabled || !node || !isPaintEnabled(node, spec.target), node?.id);
      });
      if (popup) {
        const opener = buttons.find((button) => button.id === popup?.buttonId);
        if (opener?.visible) picker.reposition(pickerAnchor(opener));
        else closePicker(true);
      }
    },
    hit(point: Point): boolean { return picker.hit(point) || (!!node && containsFieldPoint(bounds, point) && containsFieldPoint(clip, point)); },
    clearHover(): void { hovered = undefined; picker.clearHover(); fields.forEach((field) => field.clearHover()); },
    handlePointer(event: PointerEvent): boolean {
      const point = pointFromEvent(event);
      if (picker.pointerId !== undefined || picker.hit(point)) return picker.handlePointer(event);
      const owner = fields.find((field) => field.pointerId !== undefined);
      if (owner) return owner.handlePointer(event);
      if (pressed && event.pointerId !== pressed.pointerId) return true;
      const button = buttons.find((candidate) => candidate.visible && containsFieldPoint(candidate.bounds, point));
      hovered = button?.id;
      if (button || pressed) surface.style.cursor = button && !button.disabled ? 'pointer' : 'default';
      if (event.type === 'pointerdown' && button) {
        if (event.isPrimary && event.button === 0 && !button.disabled) {
          event.preventDefault();
          surface.focus({ preventScroll: true });
          pressed = { pointerId: event.pointerId, id: button.id };
          surface.setPointerCapture(event.pointerId);
        }
        return true;
      }
      if (event.type === 'pointerup' && pressed) {
        const id = pressed.id;
        release();
        if (button?.id === id) activate(button);
        return true;
      }
      if (pressed && (event.type === 'pointercancel' || event.type === 'lostpointercapture' || event.type === 'pointermove' && !(event.buttons & 1))) {
        release(); return true;
      }
      if (pressed || button) return true;
      for (const field of fields) {
        if (!field.handlePointer(event)) continue;
        fields.forEach((other) => { if (other !== field) other.clearHover(); });
        return true;
      }
      return false;
    },
    get overlay(): UiOverlay {
      if (!node || !layout) return { rectangles: [], labels: [], icons: [] };
      const rectangles: RectNode[] = [];
      const labels: TextLabel[] = [];
      const rect = (id: string, box: Rect, color: Color, radius = 0) => rectangles.push({ type: 'rect', id, ...box, cornerRadius: radius, fill: { type: 'solid', color } });
      for (const target of ['fill', 'stroke'] as const) {
        const section = layout.sections[target];
        rect(`ui-${target}-divider`, { x: section.bounds.x, y: section.bounds.y - 4, width: section.bounds.width, height: 1 }, { ...BORDER, a: BORDER.a * 0.5 });
        labels.push({ text: target === 'fill' ? 'Fill' : 'Stroke', x: section.title.x, y: section.title.y + 15, font: '500 12px system-ui, sans-serif', color: themeColor('text-muted') });
      }
      for (const button of buttons) {
        if (!button.visible) continue;
        const { x, y, width, height } = button.bounds;
        const isHover = hovered === button.id && !button.disabled;
        const active = button.kind === 'toggle' ? isPaintEnabled(node, button.target) : popup?.buttonId === button.id;
        rect(button.id, button.bounds, button.kind === 'toggle' && active ? BLUE : themeColor(isHover ? 'hover' : 'field-background'), 4);
        if (button.kind === 'toggle') {
          labels.push({ text: active ? '✓' : '−', x: x + width / 2, y: y + 15, align: 'center', font: FONT, color: { ...WHITE, a: WHITE.a * (button.disabled ? 0.4 : 1) } });
        } else {
          const showLabel = width >= 76;
          const box = { x: x + (showLabel ? 4 : (width - 24) / 2), y: y + 4, width: 24, height: height - 8 };
          for (let row = 0; row < 4; row++) for (let column = 0; column < 4; column++) {
            const value = (row + column) % 2 ? 0.35 : 0.65;
            rect(`${button.id}-check-${row}-${column}`, { x: box.x + column * 6, y: box.y + row * 6, width: 6, height: 6 }, { r: value, g: value, b: value, a: 1 });
          }
          const paint = getPaint(node, button.target);
          rectangles.push({ type: 'rect', id: `${button.id}-color`, ...box, cornerRadius: 2,
            fill: paint?.type === 'linear-gradient'
              ? { ...paint, start: { x: 0, y: 0 }, end: { x: box.width, y: 0 } }
              : paint ?? { type: 'solid', color: getPaintColor(node, button.target) } });
          if (button.disabled) rect(`${button.id}-dim`, box, { ...FIELD, a: FIELD.a * 0.6 }, 2);
          if (showLabel) labels.push({ text: paint?.type === 'linear-gradient' ? 'Linear' : 'Solid', x: x + 36, y: y + 21, font: FONT, color: { ...WHITE, a: WHITE.a * (button.disabled ? 0.3 : 1) } });
        }
        if ((focused === button.id || popup?.buttonId === button.id) && !button.disabled) rectangles.push({ type: 'rect', id: `${button.id}-focus`, ...button.bounds, cornerRadius: 4, stroke: { width: 1, paint: { type: 'solid', color: BLUE } } });
      }
      return { rectangles, labels, icons: [], clip, layers: [...fields.flatMap((field) => uiLayers(field.overlay)), ...uiLayers(picker.overlay)] };
    },
    destroy(): void { events.abort(); closePicker(false); release(); fields.forEach((field) => field.destroy()); picker.destroy(); semantics.remove(); },
  };
}
