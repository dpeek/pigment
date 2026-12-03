import { fontForRole, inspectorLabelStyle } from '../ui/typography.ts';
import { createAccordion } from '../ui/accordion.ts';
import { ACCORDION_CONTENT_RADIUS } from '../ui/accordion-layout.ts';
import { createInteractionFills } from '../ui/interaction-fill.ts';
import type { Motion } from '../core/motion.ts';
import type { Point, Rect } from '../core/geometry.ts';
import { box, column, findLayout, layout } from '../core/layout.ts';
import type { PathShape, VectorGraphic } from '../core/path.ts';
import type { PathAppearanceChange } from '../core/path-appearance.ts';
import { iconCatalog } from '../icons/index.ts';
import { clipUiLayers, uiLayers } from '../ui';
import type { UiOverlay } from '../ui';
import { createNumericField } from '../ui/numeric-field';
import { focusOutline } from '../ui/focus-ring.ts';
import { containsFieldPoint, fieldFitsClip, layoutNumericField } from '../ui/numeric-field-layout';
import { UI_TEXT_COLOR } from '../ui/panel';
import { themeColor } from '../theme.ts';

type Target = 'fill' | 'stroke';
type State = {
  graphic: VectorGraphic; shapeIndices: readonly number[]; bounds: Rect;
  panel: Rect; header: Rect; clip: Rect;
  active: boolean; busy: boolean; identity: string;
};
type Options = {
  motion?: Motion;
  semanticParent?: HTMLElement;
  onExpansionChange?(): void;
  begin(): boolean;
  preview(change: PathAppearanceChange): void;
  end(commit: boolean): void;
};
type ToggleState = boolean | 'mixed';
const EMPTY: UiOverlay = { rectangles: [], labels: [], icons: [] };
const EMPTY_BOUNDS: Rect = { x: 0, y: 0, width: 0, height: 0 };
const BLUE = themeColor('accent');
const TRANSPARENT = { r: 0, g: 0, b: 0, a: 0 };

/** GPU appearance controls for the paths owning the selected anchors. */
export function createIconPathAppearance(surface: HTMLElement, options: Options) {
  const events = new AbortController();
  const fills = createInteractionFills(options.motion);
  const accordion = createAccordion(options.semanticParent ?? surface, {
    id: 'icon-path-properties-trigger', label: 'Properties', icon: 'sliders-horizontal', labelStyle: inspectorLabelStyle,
    viewportWidth: () => surface.clientWidth,
    initiallyExpanded: true, surfaceId: 'icon-path-appearance', shadow: 'panel', motion: options.motion,
    onChange(expanded) {
      if (!expanded) {
        finish(true);
        focused = undefined;
        fills.clear();
      }
      if (current) update(current);
      options.onExpansionChange?.();
    },
  });
  const semantics = document.createElement('div');
  semantics.className = 'visually-hidden';
  semantics.setAttribute('role', 'group');
  semantics.setAttribute('aria-label', 'Properties');
  semantics.hidden = true;
  accordion.content.append(semantics);
  const buttons = new Map<Target, HTMLButtonElement>();
  let selected: PathShape[] = [];
  let bounds = EMPTY_BOUNDS;
  let panel = EMPTY_BOUNDS;
  let clip = EMPTY_BOUNDS;
  let current: State | undefined;
  let rows: Record<Target, Rect> = { fill: EMPTY_BOUNDS, stroke: EMPTY_BOUNDS };
  let visible = false;
  let disabled = true;
  let identity: string | undefined;
  let hovered: Target | undefined;
  let focused: Target | undefined;
  let pressed: { pointerId: number; target?: Target } | undefined;

  function state(target: Target): ToggleState {
    const values = selected.map((shape) => target === 'fill' ? !!shape.fill : !!shape.stroke);
    return values.every(Boolean) ? true : values.every((value) => !value) ? false : 'mixed';
  }

  function release(): void {
    const previous = pressed;
    pressed = undefined;
    if (previous && surface.hasPointerCapture(previous.pointerId)) surface.releasePointerCapture(previous.pointerId);
  }

  function toggle(target: Target): void {
    if (!visible || disabled || !accordion.expanded || !fieldFitsClip(rows[target], clip)) return;
    field.finish(true);
    if (!options.begin()) return;
    options.preview({ type: target, enabled: state(target) !== true });
    options.end(true);
  }

  for (const target of ['fill', 'stroke'] as const) {
    const button = document.createElement('button');
    button.id = `icon-path-${target}`;
    button.type = 'button';
    button.setAttribute('role', 'checkbox');
    button.setAttribute('aria-label', target === 'fill' ? 'Path fill' : 'Path stroke');
    button.addEventListener('click', () => toggle(target), { signal: events.signal });
    button.addEventListener('focus', () => { focused = target; }, { signal: events.signal });
    button.addEventListener('blur', () => { if (focused === target) focused = undefined; }, { signal: events.signal });
    semantics.append(button);
    buttons.set(target, button);
  }

  const field = createNumericField(surface, {
    id: 'icon-path-stroke-width', label: '', icon: 'stroke-width', accessibleLabel: 'Path stroke width',
    cornerRadius: ACCORDION_CONTENT_RADIUS, semanticParent: accordion.content,
    minimum: 0.1, maximum: 1000, motion: options.motion,
    format: (value) => String(Number(value.toFixed(3))),
    parse(text) {
      if (!text.trim()) return null;
      const value = Number(text);
      return Number.isFinite(value) && value >= 0.1 && value <= 1000 ? value : null;
    },
    begin: () => visible && !disabled && accordion.expanded && state('stroke') === true && options.begin(),
    preview: (value) => options.preview({ type: 'stroke-width', value }),
    end: (commit) => options.end(commit),
  });

  function pointFromEvent(event: MouseEvent): Point {
    const rect = surface.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * surface.clientWidth / rect.width,
      y: (event.clientY - rect.top) * surface.clientHeight / rect.height };
  }

  function finish(commit: boolean): void {
    field.finish(commit);
    release();
    hovered = undefined;
  }

  window.addEventListener('blur', () => finish(true), { signal: events.signal });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && pressed) { event.preventDefault(); release(); hovered = undefined; }
  }, { signal: events.signal });

  function update(next: State): void {
    current = next;
    const indices = [...new Set(next.shapeIndices)].filter((index) => Number.isInteger(index) && !!next.graphic.shapes[index]);
    const nextVisible = next.active && indices.length > 0 && next.panel.width > 0 && next.header.height > 0;
    if (identity !== next.identity || !nextVisible) fills.clear();
    if (identity !== next.identity || !nextVisible || next.busy) finish(false);
    if (!nextVisible && (accordion.content.contains(document.activeElement) || document.activeElement === accordion.trigger)) {
      if (next.active) surface.focus({ preventScroll: true });
      else (document.activeElement as HTMLElement | null)?.blur();
    }
    identity = next.identity;
    selected = indices.map((index) => next.graphic.shapes[index]!);
    bounds = next.bounds;
    panel = next.panel;
    clip = next.clip;
    visible = nextVisible;
    disabled = next.busy || !visible || !accordion.expanded;
    semantics.hidden = !visible || !accordion.expanded;
    accordion.content.inert = !visible || !accordion.expanded;
    accordion.update(visible ? next.header : undefined, undefined, undefined, panel);
    const resolved = layout(column([
      box('fill', { width: 'fill', height: 32 }),
      box('stroke', { width: 'fill', height: 32 }),
      box('width', { width: 'fill', height: 32 }),
    ], { width: 'fill', height: 'fill', gap: 8 }), bounds);
    rows = { fill: findLayout(resolved, 'fill').bounds, stroke: findLayout(resolved, 'stroke').bounds };
    for (const [target, button] of buttons) {
      button.disabled = disabled || !fieldFitsClip(rows[target], clip);
      button.hidden = !visible || !accordion.expanded || !fieldFitsClip(rows[target], clip);
      button.setAttribute('aria-checked', String(state(target)));
    }
    const widths = selected.map((shape) => (shape.stroke ?? shape.disabledStroke)?.width ?? 2);
    const value = widths[0] ?? 2;
    const mixed = widths.some((width) => width !== value);
    const widthRow = findLayout(resolved, 'width').bounds;
    field.update(value, layoutNumericField(widthRow), bounds,
      disabled || !fieldFitsClip(widthRow, clip) || state('stroke') !== true, visible ? identity : undefined, mixed ? 'Mixed' : undefined);
  }

  return {
    trigger: accordion.trigger,
    get expanded(): boolean { return accordion.expanded; },
    get expansion(): number { return accordion.expansion; },
    get pointerId(): number | undefined { return field.pointerId ?? pressed?.pointerId; },
    update,
    hit(point: Point): boolean { return visible && containsFieldPoint(panel, point); },
    clearHover(): void { hovered = undefined; field.clearHover(); },
    finish,
    handlePointer(event: PointerEvent): boolean {
      if (field.pointerId !== undefined) {
        if (event.type === 'pointercancel' && field.pointerId === event.pointerId) { field.finish(false); return true; }
        return field.handlePointer(event);
      }
      if (pressed && pressed.pointerId !== event.pointerId) return true;
      if (event.type === 'pointercancel' || event.type === 'lostpointercapture') {
        if (!pressed) return false;
        release();
        hovered = undefined;
        return true;
      }
      const point = pointFromEvent(event);
      const inside = visible && containsFieldPoint(panel, point);
      const insideBody = inside && accordion.expanded && containsFieldPoint(clip, point);
      const target = insideBody ? (['fill', 'stroke'] as const).find((candidate) =>
        fieldFitsClip(rows[candidate], clip) && containsFieldPoint(rows[candidate], point)) : undefined;
      hovered = target;
      if (pressed && event.type === 'pointerup') {
        const chosen = pressed.target === target ? target : undefined;
        release();
        if (chosen) toggle(chosen);
        return true;
      }
      if (pressed && event.type === 'pointermove' && !(event.buttons & 1)) { release(); return true; }
      if (pressed) return true;
      if (insideBody && field.handlePointer(event)) return true;
      field.clearHover();
      if (inside) surface.style.cursor = target && !disabled ? 'pointer' : 'default';
      if (event.type === 'pointerdown' && inside) {
        if (event.target instanceof Element && accordion.trigger.contains(event.target)) return true;
        event.preventDefault();
        if (event.isPrimary && event.button === 0 && !disabled && target) {
          surface.focus({ preventScroll: true });
          pressed = { pointerId: event.pointerId, target };
          surface.setPointerCapture(event.pointerId);
        }
        return true;
      }
      return inside;
    },
    get overlay(): UiOverlay {
      if (!visible) return EMPTY;
      const background = accordion.layer;
      if (accordion.expansion === 0) return background;
      const rectangles: UiOverlay['rectangles'][number][] = [];
      const labels: UiOverlay['labels'][number][] = [];
      const icons: UiOverlay['icons'][number][] = [];
      for (const target of ['fill', 'stroke'] as const) {
        const row = rows[target];
        const value = state(target);
        const size = Math.min(14, row.height - 6);
        const toggle = { x: row.x + 4, y: row.y + (row.height - size) / 2, width: size, height: size };
        const held = hovered === target && pressed?.target === target || focused === target && buttons.get(target)!.matches(':active');
        const tone = disabled ? 'disabled' : held ? 'pressed' : hovered === target ? 'hover' : 'surface';
        const background = fills.fill(target, tone, tone === 'disabled' || tone === 'surface' ? TRANSPARENT : themeColor(tone));
        if (background.a > 0) rectangles.push({ type: 'rect', id: `icon-path-${target}-hover`, ...row,
          cornerRadius: Math.min(ACCORDION_CONTENT_RADIUS, row.width / 2, row.height / 2), fill: { type: 'solid', color: background } });
        rectangles.push({ type: 'rect', id: `icon-path-${target}-box`, ...toggle, cornerRadius: 3,
          fill: { type: 'solid', color: value === false ? themeColor('field-background') : BLUE },
          stroke: { width: 1, paint: { type: 'solid', color: { ...UI_TEXT_COLOR, a: UI_TEXT_COLOR.a * (disabled ? 0.2 : 0.45) } } } });
        if (focused === target) rectangles.push(focusOutline(`icon-path-${target}-focus`, toggle, 3));
        if (value !== false) {
          icons.push({ source: iconCatalog[value === 'mixed' ? 'minus' : 'check'], ...toggle, color: UI_TEXT_COLOR });
        }
        labels.push({ text: target === 'fill' ? 'Fill' : 'Stroke', font: fontForRole('label', 12),
          x: toggle.x + size + 8, y: row.y + row.height / 2,
          color: { ...UI_TEXT_COLOR, a: UI_TEXT_COLOR.a * (disabled ? 0.4 : 1) } });
      }
      return { ...background, layers: clipUiLayers([{ rectangles, labels, icons }, ...uiLayers(field.overlay)], clip, accordion.expanded) };
    },
    destroy(): void {
      events.abort();
      finish(false);
      fills.clear();
      field.destroy();
      accordion.destroy();
    },
  };
}
