import type { Point, Rect } from '../core/geometry.ts';
import { box, column, findLayout, layout } from '../core/layout.ts';
import type { PathShape, VectorGraphic } from '../core/path.ts';
import type { PathAppearanceChange } from '../core/path-appearance.ts';
import type { RectNode } from '../scene';
import { uiLayers } from '../ui';
import type { UiOverlay } from '../ui';
import { createNumericField } from '../ui/numeric-field';
import { containsFieldPoint, layoutNumericField } from '../ui/numeric-field-layout';
import { renderPanel, UI_TEXT_COLOR } from '../ui/panel';
import { themeColor } from '../theme.ts';

type Target = 'fill' | 'stroke';
type State = {
  graphic: VectorGraphic; shapeIndices: readonly number[]; bounds: Rect;
  active: boolean; busy: boolean; identity: string;
};
type Options = {
  begin(): boolean;
  preview(change: PathAppearanceChange): void;
  end(commit: boolean): void;
};
type ToggleState = boolean | 'mixed';
const EMPTY: UiOverlay = { rectangles: [], labels: [], icons: [] };
const EMPTY_BOUNDS: Rect = { x: 0, y: 0, width: 0, height: 0 };
const BLUE = themeColor('accent');
const FONT = '12px system-ui, sans-serif';

function checkLine(id: string, from: Point, to: Point): RectNode {
  const dx = to.x - from.x, dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  return { type: 'rect', id, x: 0, y: -0.75, width: length, height: 1.5,
    transform: { a: dx / length, b: dy / length, c: -dy / length, d: dx / length, tx: from.x, ty: from.y },
    fill: { type: 'solid', color: UI_TEXT_COLOR } };
}

/** GPU appearance controls for the paths owning the selected anchors. */
export function createIconPathAppearance(surface: HTMLElement, options: Options) {
  const events = new AbortController();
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
    minimum: 0.1, maximum: 1000,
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
      if (pressed && (event.type === 'pointercancel' || event.type === 'lostpointercapture')) { release(); return true; }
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
      for (const target of ['fill', 'stroke'] as const) {
        const row = rows[target];
        const value = state(target);
        const size = Math.min(14, row.height - 6);
        const toggle = { x: row.x + 4, y: row.y + (row.height - size) / 2, width: size, height: size };
        if (hovered === target && !disabled) rectangles.push({ type: 'rect', id: `icon-path-${target}-hover`, ...row,
          cornerRadius: 4, fill: { type: 'solid', color: themeColor('hover') } });
        rectangles.push({ type: 'rect', id: `icon-path-${target}-box`, ...toggle, cornerRadius: 3,
          fill: { type: 'solid', color: value === false ? themeColor('field-background') : BLUE },
          stroke: { width: focused === target ? 1.5 : 1, paint: { type: 'solid', color: { ...UI_TEXT_COLOR, a: UI_TEXT_COLOR.a * (focused === target ? 1 : disabled ? 0.2 : 0.45) } } } });
        if (value === 'mixed') rectangles.push({ type: 'rect', id: `icon-path-${target}-mixed`,
          x: toggle.x + size * 0.25, y: toggle.y + size / 2 - 0.75, width: size / 2, height: 1.5,
          fill: { type: 'solid', color: UI_TEXT_COLOR } });
        else if (value) {
          rectangles.push(checkLine(`icon-path-${target}-check-a`,
            { x: toggle.x + size * 0.2, y: toggle.y + size * 0.5 },
            { x: toggle.x + size * 0.43, y: toggle.y + size * 0.73 }));
          rectangles.push(checkLine(`icon-path-${target}-check-b`,
            { x: toggle.x + size * 0.43, y: toggle.y + size * 0.73 },
            { x: toggle.x + size * 0.83, y: toggle.y + size * 0.3 }));
        }
        labels.push({ text: target === 'fill' ? 'Fill' : 'Stroke', font: FONT,
          x: toggle.x + size + 8, y: row.y + row.height / 2 + 4,
          color: { ...UI_TEXT_COLOR, a: UI_TEXT_COLOR.a * (disabled ? 0.4 : 1) } });
      }
      return { rectangles, labels, icons: [], clip: bounds, layers: uiLayers(field.overlay) };
    },
    destroy(): void {
      events.abort();
      finish(false);
      field.destroy();
      semantics.remove();
    },
  };
}
