import type { Point } from '../core/geometry';
import type { RectNode } from '../scene';
import type { TextLabel, UiLayer, UiOverlay } from '../ui';
import { iconCatalog } from '../icons/index.ts';
import { renderPanel, PANEL_COLOR, UI_TEXT_COLOR, UI_MUTED_COLOR } from '../ui/panel';
import { fieldFitsClip } from '../ui/numeric-field-layout';
import { clampScrollOffset, scrollOffsetFromThumb, scrollToReveal } from '../ui/scroll-container';
import { containsPoint } from './toolbar-layout';
import { ARRANGEMENT_ACTIONS, ARRANGEMENT_LABELS, layoutArrangementPanel, layoutArrangementTooltip, pickArrangementButton } from './arrangement-layout';
import type { ArrangementAction } from './arrangement';
import type { EditorActions, EditorViewState } from './view';
import { themeColor } from '../theme.ts';

const FONT = '12px system-ui, sans-serif';
const HOVER = themeColor('hover');
const PRESSED = themeColor('pressed');
const EMPTY: UiOverlay = { rectangles: [], labels: [], icons: [] };

/** Contextual arrangement controls share the editor's GPU visuals and native semantics. */
export function createArrangementPanel(
  surface: SVGSVGElement, actions: Pick<EditorActions, 'arrange'>, layerCount: () => number = () => 3,
) {
  const events = new AbortController();
  const group = document.createElement('div');
  group.id = 'editor-arrangement';
  group.className = 'visually-hidden';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Arrange selection');
  group.hidden = true;
  document.body.append(group);
  const buttons = new Map<ArrangementAction, HTMLButtonElement>();
  const measure = new OffscreenCanvas(1, 1).getContext('2d');
  if (!measure) throw new Error('Canvas2D is unavailable for measuring arrangement labels.');
  measure.font = FONT;
  let state: EditorViewState | undefined;
  let offset = 0;
  let hover: ArrangementAction | undefined;
  let hoverAt = 0;
  let focused: ArrangementAction | undefined;
  let pressed: { pointerId: number; action?: ArrangementAction; thumbGrab?: number } | undefined;

  function visible(): boolean { return (state?.selectionCount ?? 0) >= 2; }
  function enabled(action: ArrangementAction): boolean {
    return visible() && state?.gesture === null && state.tool === 'select'
      && (!action.startsWith('distribute-') || state.selectionCount >= 3);
  }
  function layout() {
    const current = layoutArrangementPanel(surface.clientWidth, surface.clientHeight, offset, layerCount());
    offset = current.scroll.offset;
    return current;
  }
  function setHover(next: ArrangementAction | undefined): void {
    if (hover === next) return;
    hover = next;
    hoverAt = performance.now();
  }
  function release(): void {
    const previous = pressed;
    pressed = undefined;
    if (previous && surface.hasPointerCapture(previous.pointerId)) surface.releasePointerCapture(previous.pointerId);
  }
  function reveal(action: ArrangementAction): void {
    const current = layout();
    const button = current.buttons.find((candidate) => candidate.action === action)!;
    offset = clampScrollOffset(scrollToReveal(offset, button.y - current.clip.y + offset, button.height, current.clip.height), current.scroll.contentHeight, current.clip.height);
  }
  function activate(action: ArrangementAction): void {
    if (enabled(action)) actions.arrange(action);
  }
  for (const action of ARRANGEMENT_ACTIONS) {
    const button = document.createElement('button');
    button.id = `editor-${action}`;
    button.type = 'button';
    button.textContent = ARRANGEMENT_LABELS[action];
    button.setAttribute('aria-label', ARRANGEMENT_LABELS[action]);
    button.addEventListener('click', () => {
      const keepFocus = document.activeElement === button;
      activate(action);
      if (keepFocus && enabled(action)) button.focus({ preventScroll: true });
    }, { signal: events.signal });
    button.addEventListener('focus', () => { focused = action; reveal(action); }, { signal: events.signal });
    button.addEventListener('blur', () => { if (focused === action) focused = undefined; }, { signal: events.signal });
    button.addEventListener('keydown', (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const available = ARRANGEMENT_ACTIONS.filter(enabled);
      const index = available.indexOf(action);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? available.length - 1
        : (index + (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1) + available.length) % available.length;
      buttons.get(available[next])?.focus({ preventScroll: true });
    }, { signal: events.signal });
    group.append(button);
    buttons.set(action, button);
  }
  function pointFromEvent(event: MouseEvent): Point {
    const rect = surface.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * surface.clientWidth / rect.width,
      y: (event.clientY - rect.top) * surface.clientHeight / rect.height };
  }
  window.addEventListener('blur', () => { release(); setHover(undefined); focused = undefined; }, { signal: events.signal });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && pressed) { event.preventDefault(); release(); setHover(undefined); }
  }, { signal: events.signal });

  return {
    update(next: EditorViewState): void {
      const wasVisible = visible();
      state = next;
      group.hidden = !visible();
      if (wasVisible !== visible()) offset = 0;
      if (!visible() || state.gesture !== null) setHover(undefined);
      if (pressed && (!visible() || state.gesture !== null || pressed.action && !enabled(pressed.action))) release();
      let restoreFocus = false;
      for (const [action, button] of buttons) {
        const disabled = !enabled(action);
        if (disabled && document.activeElement === button) restoreFocus = true;
        button.disabled = disabled;
      }
      if (restoreFocus) surface.focus({ preventScroll: true });
      if (focused && !enabled(focused)) focused = undefined;
      layout();
    },
    hit(point: Point): boolean { return visible() && containsPoint(layout().panel, point); },
    clearHover(): void { setHover(undefined); },
    handlePointer(event: PointerEvent): boolean {
      if (pressed && event.pointerId !== pressed.pointerId) return true;
      if (!visible()) return false;
      const current = layout();
      const point = pointFromEvent(event);
      const inside = containsPoint(current.panel, point);
      setHover(pickArrangementButton(current, point)?.action);
      if (inside || pressed) surface.style.cursor = hover && enabled(hover) ? 'pointer' : 'default';
      if (event.type === 'pointerdown') {
        if (!inside) return false;
        if (event.isPrimary && event.button === 0) {
          event.preventDefault();
          surface.focus({ preventScroll: true });
          pressed = { pointerId: event.pointerId, action: hover && enabled(hover) ? hover : undefined };
          if (current.scroll.track && current.scroll.thumb && containsPoint(current.scroll.track, point)) {
            const onThumb = point.y >= current.scroll.thumb.y && point.y <= current.scroll.thumb.y + current.scroll.thumb.height;
            pressed.thumbGrab = onThumb ? point.y - current.scroll.thumb.y : current.scroll.thumb.height / 2;
            offset = scrollOffsetFromThumb(current.scroll, point.y - pressed.thumbGrab);
          }
          surface.setPointerCapture(event.pointerId);
        }
        return true;
      }
      if (pressed && pressed.thumbGrab !== undefined && (event.type === 'pointermove' || event.type === 'pointerup')) {
        offset = scrollOffsetFromThumb(current.scroll, point.y - pressed.thumbGrab);
        setHover(undefined);
      }
      if (event.type === 'pointerup' && pressed) {
        const action = pressed.action;
        release();
        hoverAt = performance.now();
        if (action && action === hover) activate(action);
        return true;
      }
      if (['pointercancel', 'lostpointercapture'].includes(event.type) && pressed) {
        release(); setHover(undefined); return true;
      }
      return inside || pressed !== undefined;
    },
    handleWheel(event: WheelEvent): boolean {
      const point = pointFromEvent(event);
      if (!visible() || !containsPoint(layout().panel, point)) return false;
      event.preventDefault();
      if (state?.gesture !== null || pressed || event.ctrlKey || event.metaKey || event.altKey) return true;
      const current = layout();
      const delta = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 36 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? current.clip.height : 1);
      offset = clampScrollOffset(offset + delta, current.scroll.contentHeight, current.clip.height);
      setHover(undefined);
      return true;
    },
    get overlay(): UiOverlay {
      if (!visible()) return EMPTY;
      const current = layout();
      const panel = renderPanel('ui-arrangement-panel', current.panel, 'Arrange');
      const rectangles: RectNode[] = [];
      const icons = current.buttons.map((button) => {
        const active = enabled(button.action);
        const hovered = active && hover === button.action;
        rectangles.push({
          type: 'rect', id: `ui-${button.action}`, ...button, cornerRadius: 4,
          fill: { type: 'solid', color: hovered ? pressed?.action === button.action ? PRESSED : HOVER : PANEL_COLOR },
          stroke: focused === button.action && active ? { width: 2, paint: { type: 'solid', color: UI_TEXT_COLOR } } : undefined,
        });
        const size = Math.max(0, Math.min(20, button.width - 4, button.height - 4));
        return { source: iconCatalog[button.icon], x: button.x + (button.width - size) / 2,
          y: button.y + (button.height - size) / 2, width: size, height: size,
          color: active ? UI_TEXT_COLOR : { ...UI_TEXT_COLOR, a: UI_TEXT_COLOR.a * 0.4 } };
      });
      const labels: TextLabel[] = [{ text: 'Distribute', font: FONT, x: current.heading.x + 4, y: current.heading.y + 15, color: UI_MUTED_COLOR }];
      const layers: UiLayer[] = [{ rectangles, icons, labels, clip: current.clip }];
      if (current.scroll.thumb) layers.push({ rectangles: [{ type: 'rect', id: 'ui-arrangement-scrollbar', ...current.scroll.thumb, cornerRadius: 2,
        fill: { type: 'solid', color: { ...UI_TEXT_COLOR, a: UI_TEXT_COLOR.a * (pressed?.thumbGrab !== undefined ? 0.65 : 0.3) } } }], icons: [], labels: [], clip: current.scroll.viewport });
      const tooltipAction = !pressed && state?.gesture === null ? focused ?? (hover && performance.now() - hoverAt >= 400 ? hover : undefined) : undefined;
      const target = current.buttons.find((button) => button.action === tooltipAction);
      if (target && fieldFitsClip(target, current.clip)) {
        const label = ARRANGEMENT_LABELS[target.action];
        const hint = target.action.startsWith('distribute-') && state!.selectionCount < 3 ? 'Select at least 3 shapes' : undefined;
        const width = Math.max(measure!.measureText(label).width, hint ? measure!.measureText(hint).width : 0);
        const tooltip = layoutArrangementTooltip(surface.clientWidth, surface.clientHeight, target, width, !!hint);
        layers.push({ rectangles: [{ type: 'rect', id: 'ui-arrangement-tooltip', ...tooltip, cornerRadius: 6, fill: { type: 'solid', color: PANEL_COLOR } }], icons: [],
          labels: [{ text: label, font: FONT, x: tooltip.x + 8, y: tooltip.y + 18, color: UI_TEXT_COLOR },
            ...(hint ? [{ text: hint, font: FONT, x: tooltip.x + 8, y: tooltip.y + 34, color: UI_MUTED_COLOR }] : [])], clip: tooltip });
      }
      return { ...panel, layers };
    },
    destroy(): void { events.abort(); release(); group.remove(); },
  };
}
