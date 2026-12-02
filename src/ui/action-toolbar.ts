import type { Point } from '../core/geometry';
import type { TextLabel, UiIcon, UiOverlay, UiRect } from '../ui';
import type { IconId } from '../icons';
import { containsPoint, pickActionToolbarButton } from './action-toolbar-layout';
import type { ActionToolbarLayout } from './action-toolbar-layout';
import { BUTTON_FONT, renderButton } from './button.ts';
import { surfaceRect } from './panel';
import { measureText } from './text';
import type { TooltipTarget } from './tooltip';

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

/** Shared GPU toolbar, pointer ownership, keyboard navigation, and shortcut tooltips.
 * Callers supply semantic-only buttons and route surface pointer events here first.
 */
export function createActionToolbar<Action extends string>(
  surface: HTMLElement | SVGSVGElement, options: Options<Action>,
) {
  const events = new AbortController();
  let items = new Map<Action, ActionToolbarItem<Action>>();
  let busy = false;
  let pointer: Point | undefined;
  let focused: Action | undefined;
  let pressed: { pointerId: number; action?: Action } | undefined;
  const visible = (action: Action) => items.has(action) && !items.get(action)!.hidden;
  const enabled = (action: Action) => !busy && visible(action) && !items.get(action)!.disabled;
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
    release(); pointer = undefined; focused = undefined;
  }, { signal: events.signal });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && pressed) {
      event.preventDefault(); release(); pointer = undefined;
    }
  }, { signal: events.signal });

  return {
    update(next: readonly ActionToolbarItem<Action>[], blocked = false) {
      items = new Map(next.map((item) => [item.action, item]));
      busy = blocked;
      if (pointer && busy) { pointer = undefined; surface.style.cursor = 'default'; }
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
    clearHover() { pointer = undefined; },
    handlePointer(event: PointerEvent): boolean {
      if (pressed && event.pointerId !== pressed.pointerId) return true;
      const layout = options.layout();
      const bounds = surface.getBoundingClientRect();
      const point = { x: (event.clientX - bounds.left) * surface.clientWidth / bounds.width,
        y: (event.clientY - bounds.top) * surface.clientHeight / bounds.height };
      const inside = containsPoint(layout.panel, point);
      pointer = !busy && inside ? point : undefined;
      const hover = pointer && pickActionToolbarButton(layout, pointer)?.action;
      if (inside || pressed) surface.style.cursor = hover && enabled(hover) ? 'pointer' : 'default';
      if (event.type === 'pointerdown') {
        if (!inside) return false;
        if (!busy && event.isPrimary && event.button === 0) {
          event.preventDefault();
          surface.focus({ preventScroll: true });
          pressed = { pointerId: event.pointerId, action: hover && enabled(hover) ? hover : undefined };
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
        if (shouldActivate) activate(action);
        return true;
      }
      if ((event.type === 'pointercancel' || event.type === 'lostpointercapture') && pressed) {
        release(); pointer = undefined;
        return true;
      }
      return inside || pressed !== undefined;
    },
    get overlay(): UiOverlay {
      const layout = options.layout();
      const hover = pointer && pickActionToolbarButton(layout, pointer)?.action;
      const rectangles: UiRect[] = [surfaceRect(options.id, layout.panel, layout.panel.cornerRadius, 'panel')];
      const icons: UiIcon[] = [];
      const labels: TextLabel[] = [];
      const tooltipTargets: TooltipTarget[] = [];
      for (const button of layout.buttons) {
        const item = items.get(button.action);
        if (!item || item.hidden) continue;
        if (!busy && !pressed && button.width > 0 && button.height > 0) tooltipTargets.push({
          id: options.buttons.get(button.action)!.id, label: item.label, shortcut: item.shortcut,
          anchor: { x: button.x, width: button.width, y: layout.panel.y, height: layout.panel.height },
          hovered: button.action === hover, focused: button.action === focused,
        });
        const isEnabled = enabled(button.action);
        const isHover = button.action === hover && isEnabled;
        const drawing = renderButton({
          id: `${options.id}-${button.action}`, bounds: button, icon: item.icon, text: item.text,
          textWidth: item.icon && item.text ? measureText(item.text, BUTTON_FONT) : undefined,
          iconSize: item.text ? undefined : layout.iconSize, cornerRadius: button.cornerRadius,
        }, {
          selected: item.selected, hovered: isHover, pressed: isHover && pressed?.action === button.action,
          focused: button.action === focused, disabled: !isEnabled,
        });
        rectangles.push(...drawing.rectangles);
        icons.push(...drawing.icons);
        labels.push(...drawing.labels);
      }
      return { rectangles, labels, icons, tooltipTargets };
    },
    destroy() { events.abort(); release(); },
  };
}
