import type { Point } from '../core/geometry';
import type { RectNode } from '../scene';
import type { TextLabel, UiIcon, UiOverlay } from '../ui';
import { iconCatalog } from '../icons/index.ts';
import type { IconId } from '../icons';
import { createKeyboardShortcut } from './keyboard-shortcut';
import { containsPoint, layoutActionToolbarTooltipContents, pickActionToolbarButton } from './action-toolbar-layout';
import type { ActionToolbarLayout } from './action-toolbar-layout';

export type ActionToolbarItem<Action extends string> = {
  action: Action;
  label: string;
  icon?: IconId;
  text?: string;
  shortcut?: string;
  selected?: boolean;
  disabled?: boolean;
  hidden?: boolean;
};
type Options<Action extends string> = {
  id: string;
  buttons: ReadonlyMap<Action, HTMLButtonElement>;
  layout: () => ActionToolbarLayout<Action>;
  activate: (action: Action) => void;
  defaultAction?: Action;
};

const WHITE = { r: 1, g: 1, b: 1, a: 1 };
const DISABLED = { ...WHITE, a: 0.4 };
const BACKGROUND = { r: 36 / 255, g: 36 / 255, b: 36 / 255, a: 1 };
const HOVER = { r: 53 / 255, g: 53 / 255, b: 53 / 255, a: 1 };
const PRESSED = { r: 64 / 255, g: 64 / 255, b: 64 / 255, a: 1 };
const SELECTED = { r: 22 / 255, g: 135 / 255, b: 1, a: 1 };
const TOOLTIP_FONT = '12px system-ui, sans-serif';
const TOOLTIP_DELAY = 400;

/** Shared GPU toolbar, pointer ownership, keyboard navigation, and shortcut tooltips.
 * Callers supply semantic-only buttons and route surface pointer events here first.
 */
export function createActionToolbar<Action extends string>(
  surface: HTMLElement | SVGSVGElement, options: Options<Action>,
) {
  const events = new AbortController();
  let items = new Map<Action, ActionToolbarItem<Action>>();
  let busy = false;
  let hover: Action | undefined;
  let hoverStartedAt = 0;
  let focused: Action | undefined;
  let pressed: { pointerId: number; action?: Action } | undefined;
  let textContext: OffscreenCanvasRenderingContext2D | null | undefined;
  function measureText(text: string, font: string): number {
    if (textContext === undefined) textContext = new OffscreenCanvas(1, 1).getContext('2d');
    if (!textContext) throw new Error('Canvas2D is unavailable for measuring toolbar labels.');
    textContext.font = font;
    return textContext.measureText(text).width;
  }
  const visible = (action: Action) => items.has(action) && !items.get(action)!.hidden;
  const enabled = (action: Action) => !busy && visible(action) && !items.get(action)!.disabled;
  function setHover(action: Action | undefined): void {
    if (hover === action) return;
    hover = action;
    hoverStartedAt = performance.now();
  }
  function activate(action: Action): void {
    if (enabled(action)) options.activate(action);
  }
  function focusDefault(): void {
    const action = options.defaultAction && enabled(options.defaultAction) ? options.defaultAction
      : [...options.buttons.keys()].find(enabled);
    if (action) options.buttons.get(action)!.focus({ preventScroll: true });
    else surface.focus({ preventScroll: true });
  }
  function release(): void {
    const previous = pressed;
    pressed = undefined;
    if (previous && surface.hasPointerCapture(previous.pointerId)) surface.releasePointerCapture(previous.pointerId);
  }

  for (const [action, button] of options.buttons) {
    button.addEventListener('click', () => {
      const keepFocus = document.activeElement === button;
      activate(action);
      if (keepFocus) {
        if (!button.hidden && !button.disabled) button.focus({ preventScroll: true });
        else focusDefault();
      }
    }, { signal: events.signal });
    button.addEventListener('focus', () => { focused = action; }, { signal: events.signal });
    button.addEventListener('blur', () => { if (focused === action) focused = undefined; }, { signal: events.signal });
    button.addEventListener('keydown', (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const available = options.layout().buttons.filter((candidate) => enabled(candidate.action));
      const index = available.findIndex((candidate) => candidate.action === action);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? available.length - 1
        : (index + (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1) + available.length) % available.length;
      if (available[next]) options.buttons.get(available[next].action)?.focus({ preventScroll: true });
    }, { signal: events.signal });
  }
  window.addEventListener('blur', () => {
    release(); setHover(undefined); focused = undefined;
  }, { signal: events.signal });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && pressed) {
      event.preventDefault(); release(); setHover(undefined);
    }
  }, { signal: events.signal });

  return {
    update(next: readonly ActionToolbarItem<Action>[], blocked = false) {
      items = new Map(next.map((item) => [item.action, item]));
      busy = blocked;
      if (hover && (!visible(hover) || busy)) { setHover(undefined); surface.style.cursor = 'default'; }
      if (pressed && (busy || pressed.action !== undefined && !enabled(pressed.action))) release();
      let restoreFocus = false;
      for (const [action, button] of options.buttons) {
        const item = items.get(action);
        const hidden = !visible(action);
        const disabled = !enabled(action);
        if ((hidden || disabled) && document.activeElement === button) restoreFocus = true;
        button.hidden = hidden;
        button.disabled = disabled;
        if (item) button.setAttribute('aria-label', item.label);
        if (item?.selected !== undefined) button.setAttribute('aria-pressed', String(item.selected));
        else button.removeAttribute('aria-pressed');
      }
      if (focused && !enabled(focused)) focused = undefined;
      if (restoreFocus) focusDefault();
    },
    hit(point: Point): boolean { return containsPoint(options.layout().panel, point); },
    clearHover() { setHover(undefined); },
    handlePointer(event: PointerEvent): boolean {
      if (pressed && event.pointerId !== pressed.pointerId) return true;
      const layout = options.layout();
      const bounds = surface.getBoundingClientRect();
      const point = { x: (event.clientX - bounds.left) * surface.clientWidth / bounds.width,
        y: (event.clientY - bounds.top) * surface.clientHeight / bounds.height };
      const hit = pickActionToolbarButton(layout, point);
      const inside = containsPoint(layout.panel, point);
      setHover(!busy && inside ? hit?.action : undefined);
      if (inside || pressed) surface.style.cursor = hover && enabled(hover) ? 'pointer' : 'default';
      if (event.type === 'pointerdown') {
        if (!inside) return false;
        if (!busy && event.isPrimary && event.button === 0) {
          event.preventDefault();
          surface.focus({ preventScroll: true });
          pressed = { pointerId: event.pointerId, action: hover && enabled(hover) ? hover : undefined };
          hoverStartedAt = performance.now();
          surface.setPointerCapture(event.pointerId);
        }
        return true;
      }
      if (event.type === 'pointerup' && pressed) {
        const action = pressed.action;
        // Releasing capture can synchronously deliver a lost-capture event and
        // clear hover. Decide from the actual pointer-up position first.
        const shouldActivate = action !== undefined && action === hover;
        release();
        hoverStartedAt = performance.now();
        if (shouldActivate) activate(action);
        return true;
      }
      if ((event.type === 'pointercancel' || event.type === 'lostpointercapture') && pressed) {
        release(); setHover(undefined);
        return true;
      }
      return inside || pressed !== undefined;
    },
    get overlay(): UiOverlay {
      const layout = options.layout();
      const rectangles: RectNode[] = [{ type: 'rect', id: options.id, ...layout.panel,
        fill: { type: 'solid', color: BACKGROUND } }];
      const icons: UiIcon[] = [];
      const labels: TextLabel[] = [];
      for (const button of layout.buttons) {
        const item = items.get(button.action);
        if (!item || item.hidden) continue;
        const isEnabled = enabled(button.action);
        const isHover = button.action === hover && isEnabled;
        rectangles.push({ type: 'rect', id: `${options.id}-${button.action}`, ...button,
          fill: { type: 'solid', color: item.selected ? SELECTED
            : isHover && pressed?.action === button.action ? PRESSED : isHover ? HOVER : BACKGROUND },
          stroke: button.action === focused && isEnabled
            ? { width: 2, paint: { type: 'solid', color: WHITE } } : undefined });
        const color = isEnabled ? WHITE : DISABLED;
        if (item.icon) icons.push({ source: iconCatalog[item.icon],
          x: button.x + (button.width - layout.iconSize) / 2,
          y: button.y + (button.height - layout.iconSize) / 2,
          width: layout.iconSize, height: layout.iconSize, color });
        else if (item.text) labels.push({ text: item.text, font: '500 12px system-ui, sans-serif',
          x: button.x + button.width / 2, y: button.y + button.height / 2 + 4, align: 'center', color });
      }
      const tooltipAction = !pressed && !busy
        ? focused ?? (hover && performance.now() - hoverStartedAt >= TOOLTIP_DELAY ? hover : undefined) : undefined;
      const target = layout.buttons.find((button) => button.action === tooltipAction);
      const item = target && items.get(target.action);
      if (target && item) {
        const badge = item.shortcut ? createKeyboardShortcut(item.shortcut, measureText) : undefined;
        const tooltip = layoutActionToolbarTooltipContents(surface.clientWidth, target, measureText(item.label, TOOLTIP_FONT), badge);
        rectangles.push({ type: 'rect', id: `${options.id}-tooltip`, ...tooltip.panel, cornerRadius: 6,
          fill: { type: 'solid', color: BACKGROUND } });
        labels.push({ text: item.label, font: TOOLTIP_FONT, x: tooltip.label.x,
          y: tooltip.label.y + tooltip.label.height / 2 + 4, color: WHITE });
        if (badge && tooltip.shortcut) {
          const drawing = badge.render(tooltip.shortcut.x, tooltip.shortcut.y, `${options.id}-shortcut`);
          rectangles.push(...drawing.rectangles); labels.push(...drawing.labels);
        }
      }
      return { rectangles, labels, icons };
    },
    destroy() { events.abort(); release(); },
  };
}
