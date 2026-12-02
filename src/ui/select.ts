import type { Point, Rect } from '../core/geometry.ts';
import { iconCatalog } from '../icons/index.ts';
import type { IconId } from '../icons/index.ts';
import { themeColor } from '../theme.ts';
import type { UiLayer } from '../ui.ts';
import { containsFieldPoint } from './numeric-field-layout.ts';
import { surfaceRect } from './panel.ts';
import { clampScrollOffset, scrollOffsetFromThumb, scrollToReveal } from './scroll-container.ts';
import { layoutSelectPopup, selectOptionAt, SELECT_ROW_HEIGHT } from './select-layout.ts';
import { fitLabel } from './text.ts';

export type SelectOption<Value extends string = string> = { value: Value; label: string; icon?: IconId };
export type SelectOptions<Value extends string> = {
  id: string;
  label: string;
  options: readonly SelectOption<Value>[];
  placeholder?: string;
  onChange(value: Value): void;
  onOpen?(): void;
};
type Press = { pointerId: number; part: 'field' | 'option' | 'scroll'; index?: number; grab?: number };
const FONT = '13px system-ui, sans-serif';

/** GPU select with a single semantic focus target; highlighted choices commit explicitly. */
export function createSelect<Value extends string>(surface: HTMLElement | SVGSVGElement, config: SelectOptions<Value>) {
  const events = new AbortController();
  const semantic = document.createElement('div');
  semantic.className = 'visually-hidden';
  const trigger = document.createElement('button');
  trigger.id = config.id;
  trigger.type = 'button';
  trigger.setAttribute('role', 'combobox');
  trigger.setAttribute('aria-label', config.label);
  trigger.setAttribute('aria-haspopup', 'listbox');
  const listbox = document.createElement('div');
  listbox.id = `${config.id}-listbox`;
  listbox.setAttribute('role', 'listbox');
  listbox.setAttribute('aria-label', config.label);
  trigger.setAttribute('aria-controls', listbox.id);
  const optionElements = config.options.map((option, index) => {
    const element = document.createElement('div');
    element.id = `${config.id}-option-${index}`;
    element.setAttribute('role', 'option');
    element.textContent = option.label;
    element.addEventListener('click', () => { if (opened) commit(index); }, { signal: events.signal });
    listbox.append(element);
    return element;
  });
  semantic.append(trigger, listbox);
  document.body.append(semantic);
  let value: Value | undefined;
  let bounds: Rect | undefined;
  let contextKey: unknown;
  let disabled = true;
  let opened = false;
  let hovered = false;
  let active = -1;
  let offset = 0;
  let pressed: Press | undefined;
  let search = '';
  let searchTime = 0;

  function layout() {
    return layoutSelectPopup(bounds!, { x: 0, y: 0, width: surface.clientWidth, height: surface.clientHeight }, config.options.length, offset);
  }
  function sync(): void {
    semantic.hidden = !bounds;
    trigger.hidden = !bounds;
    trigger.disabled = disabled || !bounds || !config.options.length;
    trigger.value = value ?? '';
    trigger.textContent = config.options.find((option) => option.value === value)?.label ?? config.placeholder ?? 'Select…';
    trigger.setAttribute('aria-expanded', String(opened));
    listbox.hidden = !opened;
    if (opened && active >= 0) trigger.setAttribute('aria-activedescendant', optionElements[active].id);
    else trigger.removeAttribute('aria-activedescendant');
    optionElements.forEach((element, index) => element.setAttribute('aria-selected', String(config.options[index].value === value)));
  }
  function release(): Press | undefined {
    const previous = pressed;
    pressed = undefined;
    if (previous && surface.hasPointerCapture(previous.pointerId)) surface.releasePointerCapture(previous.pointerId);
    return previous;
  }
  function close(focus = false): void {
    opened = false;
    search = '';
    release();
    sync();
    if (focus && !trigger.disabled) trigger.focus({ preventScroll: true });
  }
  function highlight(index: number, reveal = true): void {
    active = Math.max(0, Math.min(config.options.length - 1, index));
    if (reveal) {
      const { scroll } = layout();
      offset = clampScrollOffset(scrollToReveal(scroll.offset, active * SELECT_ROW_HEIGHT, SELECT_ROW_HEIGHT, scroll.viewport.height),
        scroll.contentHeight, scroll.viewport.height);
    }
    sync();
  }
  function open(): void {
    if (trigger.disabled || opened) return;
    const owner = contextKey;
    config.onOpen?.();
    if (trigger.disabled || owner !== contextKey) return;
    opened = true;
    offset = 0;
    search = '';
    highlight(Math.max(0, config.options.findIndex((option) => option.value === value)));
    trigger.focus({ preventScroll: true });
  }
  function commit(index: number): void {
    const option = config.options[index];
    if (!opened || trigger.disabled || !option) return;
    const changed = option.value !== value;
    value = option.value;
    close(true);
    if (changed) config.onChange(option.value);
  }
  function pointFromEvent(event: MouseEvent): Point {
    const rect = surface.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * surface.clientWidth / rect.width,
      y: (event.clientY - rect.top) * surface.clientHeight / rect.height };
  }
  function hitPopup(point: Point): boolean { return opened && containsFieldPoint(layout().panel, point); }
  function hit(point: Point): boolean { return !!bounds && (containsFieldPoint(bounds, point) || hitPopup(point)); }

  trigger.addEventListener('click', () => { if (opened) close(); else open(); }, { signal: events.signal });
  trigger.addEventListener('blur', () => close(), { signal: events.signal });
  window.addEventListener('blur', () => close(), { signal: events.signal });
  window.addEventListener('pointerdown', (event) => {
    if (opened && !semantic.contains(event.target as Node) && !hit(pointFromEvent(event))) close();
  }, { signal: events.signal, capture: true });
  window.addEventListener('keydown', (event) => {
    if (trigger.disabled || document.activeElement !== trigger || event.isComposing || event.defaultPrevented) return;
    if (event.key === 'Tab') { close(); return; }
    if (event.ctrlKey || event.metaKey) { close(); return; }
    if (event.altKey && event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const navigation = ['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp'];
    if (event.key === 'Escape') close();
    else if (event.key === 'Enter' || event.key === ' ' && (!search || Date.now() - searchTime > 700)) {
      if (opened) commit(active); else open();
    } else if (navigation.includes(event.key)) {
      const wasOpen = opened;
      open();
      if (!opened) return;
      search = '';
      if (event.altKey && event.key === 'ArrowUp') commit(active);
      else if (event.key === 'Home') highlight(0);
      else if (event.key === 'End') highlight(config.options.length - 1);
      else if (wasOpen) highlight(active + (event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : event.key === 'PageDown' ? 8 : -8));
    } else if (event.key.length === 1 && !event.altKey) {
      open();
      if (!opened) return;
      const now = Date.now();
      search = (now - searchTime > 700 ? '' : search) + event.key.toLocaleLowerCase();
      searchTime = now;
      const repeated = [...search].every((character) => character === search[0]);
      const prefix = repeated ? search[0] : search;
      const start = repeated ? active + 1 : active;
      for (let step = 0; step < config.options.length; step++) {
        const index = (start + step) % config.options.length;
        if (config.options[index].label.toLocaleLowerCase().startsWith(prefix)) { highlight(index); break; }
      }
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }, { signal: events.signal, capture: true });
  sync();

  return {
    trigger,
    get isOpen() { return opened; },
    get pointerId() { return pressed?.pointerId; },
    hit, hitPopup, close,
    clearHover(): void { hovered = false; },
    update(nextValue: Value | undefined, nextBounds: Rect | undefined, nextDisabled = false, nextContextKey?: unknown): void {
      if (!nextBounds || nextDisabled || contextKey !== nextContextKey || value !== nextValue) close();
      value = nextValue;
      bounds = nextBounds;
      disabled = nextDisabled;
      contextKey = nextContextKey;
      if (opened) offset = layout().scroll.offset;
      sync();
    },
    handlePointer(event: PointerEvent): boolean {
      const point = pointFromEvent(event);
      hovered = !!bounds && containsFieldPoint(bounds, point);
      const insidePopup = hitPopup(point);
      const current = opened ? layout() : undefined;
      const index = current && insidePopup ? selectOptionAt(current, point) : undefined;
      if (pressed && event.pointerId !== pressed.pointerId) return true;
      if (pressed && (['pointercancel', 'lostpointercapture'].includes(event.type) || event.type === 'pointermove' && !(event.buttons & 1))) {
        release(); return true;
      }
      if (pressed?.part === 'scroll' && current && (event.type === 'pointermove' || event.type === 'pointerup')) {
        offset = scrollOffsetFromThumb(current.scroll, point.y - pressed.grab!);
      } else if (index !== undefined && event.type === 'pointermove') highlight(index, false);
      if (hovered || insidePopup || pressed) surface.style.cursor = !trigger.disabled && (hovered || index !== undefined) ? 'pointer' : 'default';
      if (event.type === 'pointerdown' && (hovered || insidePopup)) {
        if (trigger.disabled || !event.isPrimary || event.button !== 0) return true;
        event.preventDefault();
        trigger.focus({ preventScroll: true });
        if (insidePopup && current?.scroll.track && containsFieldPoint(current.scroll.track, point)) {
          const { scroll } = current;
          const onThumb = containsFieldPoint(scroll.thumb!, point);
          pressed = { pointerId: event.pointerId, part: 'scroll', grab: onThumb ? point.y - scroll.thumb!.y : scroll.thumb!.height / 2 };
          offset = scrollOffsetFromThumb(scroll, point.y - pressed.grab!);
        } else pressed = { pointerId: event.pointerId, part: insidePopup ? 'option' : 'field', index };
        surface.setPointerCapture(event.pointerId);
        return true;
      }
      if (event.type === 'pointerup' && pressed) {
        const onField = hovered;
        const previous = release()!;
        if (previous.part === 'field' && onField) { if (opened) close(); else open(); }
        else if (previous.part === 'option' && index !== undefined && index === previous.index) commit(index);
        return true;
      }
      return hovered || insidePopup || !!pressed;
    },
    handleWheel(event: WheelEvent): boolean {
      if (!hitPopup(pointFromEvent(event))) return false;
      event.preventDefault();
      if (!event.ctrlKey && !event.metaKey) {
        const { scroll } = layout();
        const delta = event.deltaY * (event.deltaMode === 1 ? SELECT_ROW_HEIGHT : event.deltaMode === 2 ? scroll.viewport.height : 1);
        offset = clampScrollOffset(scroll.offset + delta, scroll.contentHeight, scroll.viewport.height);
      }
      return true;
    },
    get layers(): UiLayer[] {
      if (!bounds) return [];
      const option = config.options.find((option) => option.value === value);
      const color = themeColor(trigger.disabled ? 'text-muted' : 'text');
      const { x, y, width, height } = bounds;
      return [{
        rectangles: [{ type: 'rect', id: config.id, ...bounds, cornerRadius: 4,
          fill: { type: 'solid', color: themeColor(!trigger.disabled && (hovered || opened) ? 'hover' : 'field-background') },
          stroke: document.activeElement === trigger ? { width: 1, paint: { type: 'solid', color: themeColor('accent') } } : undefined }],
        icons: [...(option?.icon ? [{ source: iconCatalog[option.icon], x: x + 8, y: y + (height - 16) / 2, width: 16, height: 16, color }] : []),
          { source: iconCatalog['chevron-down'], x: x + width - 22, y: y + (height - 16) / 2, width: 16, height: 16, color }],
        labels: [{ text: fitLabel(trigger.textContent ?? '', width - (option?.icon ? 60 : 36), FONT), font: FONT,
          x: x + (option?.icon ? 32 : 8), y: y + height / 2, color }], clip: bounds,
      }];
    },
    get popupLayers(): UiLayer[] {
      if (!opened) return [];
      const current = layout();
      const layers: UiLayer[] = [{ rectangles: [surfaceRect(`${config.id}-select-popup`, current.panel, 6, 'panel')], labels: [], icons: [] }];
      for (const { index, bounds: row } of current.rows) {
        const option = config.options[index];
        const color = themeColor('text');
        const selected = option.value === value;
        const x = row.x + (option.icon ? 32 : 8);
        layers.push({
          rectangles: [{ type: 'rect', id: `${config.id}-row-${index}`, ...row, cornerRadius: 3,
            fill: { type: 'solid', color: themeColor(index === active ? 'hover' : 'surface') } }],
          labels: [{ text: fitLabel(option.label, row.width - (x - row.x) - 28, FONT), font: FONT, x, y: row.y + row.height / 2, color }],
          icons: [...(option.icon ? [{ source: iconCatalog[option.icon], x: row.x + 8, y: row.y + 8, width: 16, height: 16, color }] : []),
            ...(selected ? [{ source: iconCatalog.check, x: row.x + row.width - 22, y: row.y + 8, width: 16, height: 16, color: themeColor('accent') }] : [])],
          clip: current.scroll.viewport,
        });
      }
      if (current.scroll.thumb) layers.push({ rectangles: [{ type: 'rect', id: `${config.id}-scrollbar`, ...current.scroll.thumb,
        cornerRadius: 2, fill: { type: 'solid', color: themeColor('text-muted') } }], labels: [], icons: [] });
      return layers;
    },
    destroy(): void { events.abort(); release(); semantic.remove(); },
  };
}
