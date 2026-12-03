import { fontForRole } from '../ui/typography.ts';
import { createInteractionFills } from '../ui/interaction-fill.ts';
import type { Motion } from '../core/motion.ts';
import type { Point, Rect } from '../core/geometry.ts';
import { box, column, findLayout, layout } from '../core/layout.ts';
import type { PathShape, VectorGraphic } from '../core/path.ts';
import type { PathAppearanceChange } from '../core/path-appearance.ts';
import { iconCatalog } from '../icons/index.ts';
import { uiLayers } from '../ui';
import type { UiOverlay } from '../ui';
import { createNumericField } from '../ui/numeric-field';
import { focusOutline } from '../ui/focus-ring.ts';
import { containsFieldPoint, layoutNumericField } from '../ui/numeric-field-layout';
import { renderPanel, UI_TEXT_COLOR } from '../ui/panel';
import { themeColor } from '../theme.ts';

type Target = 'fill' | 'stroke';
type State = {
  graphic: VectorGraphic; shapeIndices: readonly number[]; bounds: Rect;
  active: boolean; busy: boolean; identity: string;
};
type Options = {
  motion?: Motion;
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
  const semantics = document.createElement('div');
  semantics.className = 'visually-hidden';
  semantics.setAttribute('role', 'group');
  semantics.setAttribute('aria-label', 'Path appearance');
  semantics.hidden = true;
  surface.append(semantics);
  const buttons = new Map<Target, HTMLButtonElement>();
  let selected: PathShape[] = [];
  let bounds = EMPTY_BOUNDS;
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
    if (!visible || disabled) return;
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
    minimum: 0.1, maximum: 1000, motion: options.motion,
    format: (value) => String(Number(value.toFixed(3))),
    parse(text) {
      if (!text.trim()) return null;
      const value = Number(text);
      return Number.isFinite(value) && value >= 0.1 && value <= 1000 ? value : null;
    },
    begin: () => visible && !disabled && state('stroke') === true && options.begin(),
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

  return {
    update(next: State): void {
      const indices = [...new Set(next.shapeIndices)].filter((index) => Number.isInteger(index) && !!next.graphic.shapes[index]);
      const nextVisible = next.active && indices.length > 0 && next.bounds.width >= 48 && next.bounds.height >= 80;
      if (identity !== next.identity || !nextVisible) fills.clear();
      if (identity !== next.identity || !nextVisible || next.busy) finish(false);
      identity = next.identity;
      selected = indices.map((index) => next.graphic.shapes[index]!);
      bounds = next.bounds;
      visible = nextVisible;
      disabled = next.busy || !visible;
      semantics.hidden = !visible;
      const scale = Math.min(1, Math.max(0, bounds.height) / 132);
      const resolved = layout(column([
        box('header', { width: 'fill', height: 20 * scale }),
        box('fill', { width: 'fill', height: 28 * scale }),
        box('stroke', { width: 'fill', height: 28 * scale }),
        box('width', { width: 'fill', height: 28 * scale }),
      ], { width: 'fill', height: 'fill', padding: 8 * scale, gap: 4 * scale }), bounds);
      rows = { fill: findLayout(resolved, 'fill').bounds, stroke: findLayout(resolved, 'stroke').bounds };
      for (const [target, button] of buttons) {
        button.disabled = disabled;
        button.hidden = !visible;
        button.setAttribute('aria-checked', String(state(target)));
      }
      const widths = selected.map((shape) => (shape.stroke ?? shape.disabledStroke)?.width ?? 2);
      const value = widths[0] ?? 2;
      const mixed = widths.some((width) => width !== value);
      field.update(value, layoutNumericField(findLayout(resolved, 'width').bounds), bounds,
        disabled || state('stroke') !== true, visible ? identity : undefined, mixed ? 'Mixed' : undefined);
    },
    hit(point: Point): boolean { return visible && containsFieldPoint(bounds, point); },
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
      const inside = visible && containsFieldPoint(bounds, point);
      const target = inside ? (['fill', 'stroke'] as const).find((candidate) => containsFieldPoint(rows[candidate], point)) : undefined;
      hovered = target;
      if (pressed && event.type === 'pointerup') {
        const chosen = pressed.target === target ? target : undefined;
        release();
        if (chosen) toggle(chosen);
        return true;
      }
      if (pressed && event.type === 'pointermove' && !(event.buttons & 1)) { release(); return true; }
      if (pressed) return true;
      if (field.handlePointer(event)) return true;
      if (inside) surface.style.cursor = target && !disabled ? 'pointer' : 'default';
      if (event.type === 'pointerdown' && inside) {
        event.preventDefault();
        if (event.isPrimary && event.button === 0 && !disabled) {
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
      const panel = renderPanel('icon-path-appearance', bounds, selected.length > 1 ? 'Paths' : 'Path');
      const rectangles = [...panel.rectangles];
      const labels = [...panel.labels];
      const icons = [...panel.icons];
      for (const target of ['fill', 'stroke'] as const) {
        const row = rows[target];
        const value = state(target);
        const size = Math.min(14, row.height - 6);
        const toggle = { x: row.x + 4, y: row.y + (row.height - size) / 2, width: size, height: size };
        const held = hovered === target && pressed?.target === target || focused === target && buttons.get(target)!.matches(':active');
        const tone = disabled ? 'disabled' : held ? 'pressed' : hovered === target ? 'hover' : 'surface';
        const background = fills.fill(target, tone, tone === 'disabled' || tone === 'surface' ? TRANSPARENT : themeColor(tone));
        if (background.a > 0) rectangles.push({ type: 'rect', id: `icon-path-${target}-hover`, ...row,
          cornerRadius: 4, fill: { type: 'solid', color: background } });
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
      return { rectangles, labels, icons, clip: bounds, layers: uiLayers(field.overlay) };
    },
    destroy(): void {
      events.abort();
      finish(false);
      fills.clear();
      field.destroy();
      semantics.remove();
    },
  };
}
