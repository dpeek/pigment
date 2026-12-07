import { intersectRects, type Point, type Rect } from '../core/geometry.ts';
import type { Motion } from '../core/motion.ts';
import { iconCatalog } from '../icons/index.ts';
import type { IconId } from '../icons/index.ts';
import { fontMetricsRevision } from '../text-metrics.ts';
import { themeColor } from '../theme.ts';
import type { UiLayer } from '../ui.ts';
import { createInteractionFills } from './interaction-fill.ts';
import { renderListRow } from './list-row.ts';
import { metricsRevision, uiMetrics } from './metrics.ts';
import { containsFieldPoint } from './numeric-field-layout.ts';
import { surfaceRect } from './panel.ts';
import { clampScrollOffset, scrollOffsetFromThumb, scrollToReveal } from './scroll-container.ts';
import { layoutSelectContent, layoutSelectPopup, resolveSelectSize, selectFieldWidth, selectOptionAt } from './select-layout.ts';
import { layoutLabel, measureText, uiLabelMetricsRevision, type ShapeLabel } from './text.ts';
import type { ControlLabelStyle } from './typography.ts';

export type SelectOption<Value extends string = string> = { value: Value; label: string; icon?: IconId };
type SelectContent = Pick<SelectOption, 'label' | 'icon'>;
/** Omit width to fit the current value or placeholder, measured from the left edge. */
export type SelectBounds = Omit<Rect, 'width'> & { width?: number };

export function measureSelectWidth(option: SelectContent, style = resolveSelectSize(), shapeLabel?: ShapeLabel): number {
  const advance = shapeLabel?.(option.label, style.font)?.advance ?? measureText(option.label, style.font);
  return selectFieldWidth(advance, !!option.icon, style);
}

export type SelectOptions<Value extends string> = {
  id: string;
  label: string;
  options: readonly SelectOption<Value>[];
  placeholder?: string;
  labelForUnlistedValue?(value: Value): string;
  /** A fixed label style for chrome with its own type hierarchy. */
  labelStyle?: ControlLabelStyle;
  labelShaper?: () => ShapeLabel | undefined;
  /** Override the theme radius when the field nests inside a rounded panel. */
  cornerRadius?: number;
  semanticParent?: HTMLElement;
  motion?: Motion;
  /** Restrict the popup to a pane in the surface's coordinate system. */
  popupViewport?: () => Rect;
  onChange(value: Value): void;
  onOpen?(): void;
};
export type SelectFieldState = { hovered?: boolean; focused?: boolean };
type Press = { pointerId: number; part: 'field' | 'option' | 'scroll'; index?: number; grab?: number };

/** GPU select with a single semantic focus target; highlighted choices commit explicitly. */
export function createSelect<Value extends string>(surface: HTMLElement | SVGSVGElement, config: SelectOptions<Value>) {
  const events = new AbortController();
  const fieldFills = createInteractionFills(config.motion);
  const optionFills = createInteractionFills(config.motion);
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
  (config.semanticParent ?? document.body).append(semantic);
  let value: Value | undefined;
  let placement: SelectBounds | undefined;
  const placeholder = { label: config.placeholder ?? 'Select…' };
  let displayed: SelectContent = placeholder;
  let contextKey: unknown;
  let disabled = true;
  let opened = false;
  let focusOnTap = false;
  let hovered = false;
  let hoveredOption: number | undefined;
  let pointerHighlight = false;
  let active = -1;
  let offset = 0;
  let pressed: Press | undefined;
  let search = '';
  let searchTime = 0;

  let measuredOptions = '', optionWidth = 0;
  let measuredShaper: ShapeLabel | undefined;
  function fieldBounds(style?: ReturnType<typeof resolveSelectSize>): Rect | undefined {
    if (!placement) return undefined;
    return { ...placement, width: placement.width ?? measureSelectWidth(displayed,
      style ?? resolveSelectSize(config.labelStyle), config.labelShaper?.()) };
  }
  function layout(style = resolveSelectSize(config.labelStyle)) {
    const key = `${style.font},${fontMetricsRevision},${uiLabelMetricsRevision},${metricsRevision()}`;
    const shapeLabel = config.labelShaper?.();
    if (measuredOptions !== key || measuredShaper !== shapeLabel) {
      optionWidth = 0;
      for (const option of config.options) {
        optionWidth = Math.max(optionWidth, measureSelectWidth(option, style, shapeLabel));
      }
      measuredOptions = key;
      measuredShaper = shapeLabel;
    }
    const viewport = config.popupViewport?.() ?? { x: 0, y: 0, width: surface.clientWidth, height: surface.clientHeight };
    return layoutSelectPopup(fieldBounds(style)!, viewport, config.options.length, offset, style.height, optionWidth);
  }
  function sync(): void {
    semantic.hidden = !placement;
    trigger.hidden = !placement;
    trigger.disabled = disabled || !placement || !config.options.length;
    trigger.value = value ?? '';
    const option = config.options.find((option) => option.value === value);
    displayed = option ?? (value !== undefined && config.labelForUnlistedValue
      ? { label: config.labelForUnlistedValue(value) } : placeholder);
    trigger.textContent = displayed.label;
    trigger.setAttribute('aria-expanded', String(opened));
    listbox.hidden = !opened;
    if (!opened) trigger.removeAttribute('aria-activedescendant');
    optionElements.forEach((element, index) => element.setAttribute('aria-selected', String(config.options[index].value === value)));
  }
  function release(): Press | undefined {
    const previous = pressed;
    pressed = undefined;
    if (previous && surface.hasPointerCapture(previous.pointerId)) surface.releasePointerCapture(previous.pointerId);
    return previous;
  }
  function focusTrigger(): void { trigger.focus({ preventScroll: true }); }
  function close(focus = false): void {
    focusOnTap = false;
    opened = false;
    hoveredOption = undefined;
    pointerHighlight = false;
    optionFills.clear();
    search = '';
    release();
    sync();
    if (focus && !trigger.disabled) focusTrigger();
  }
  function highlight(index: number, reveal = true): void {
    pointerHighlight = !reveal;
    const next = Math.max(0, Math.min(config.options.length - 1, index));
    if (!reveal && active === next) return;
    active = next;
    if (reveal) {
      // Keyboard navigation paints the active descendant in the same frame.
      optionFills.clear();
      const { scroll, rowHeight } = layout();
      offset = clampScrollOffset(scrollToReveal(scroll.offset, active * rowHeight, rowHeight, scroll.viewport.height),
        scroll.contentHeight, scroll.viewport.height);
    }
    trigger.setAttribute('aria-activedescendant', optionElements[active].id);
  }
  function open(pointerType?: string): void {
    if (trigger.disabled || opened) return;
    const owner = contextKey;
    config.onOpen?.();
    if (trigger.disabled || owner !== contextKey) return;
    opened = true;
    if (!pointerType) fieldFills.clear();
    offset = 0;
    search = '';
    highlight(Math.max(0, config.options.findIndex((option) => option.value === value)));
    sync();
    // A tap gives the surface focus after pointerup. Wait for its click before transferring focus.
    focusOnTap = pointerType === 'touch' && document.activeElement !== trigger;
    if (!focusOnTap) focusTrigger();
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
  function hit(point: Point): boolean {
    const bounds = fieldBounds();
    return !!bounds && (containsFieldPoint(bounds, point) || hitPopup(point));
  }

  trigger.addEventListener('click', () => { if (opened) close(); else open(); }, { signal: events.signal });
  trigger.addEventListener('blur', () => close(), { signal: events.signal });
  window.addEventListener('blur', () => close(), { signal: events.signal });
  window.addEventListener('click', () => {
    if (focusOnTap) { focusOnTap = false; focusTrigger(); }
  }, { capture: true, signal: events.signal });
  window.addEventListener('pointerdown', (event) => {
    if (opened && !semantic.contains(event.target as Node) && !hit(pointFromEvent(event))) close();
  }, { signal: events.signal, capture: true });
  window.addEventListener('keydown', (event) => {
    if (trigger.disabled || document.activeElement !== trigger || event.isComposing || event.defaultPrevented) return;
    if (event.key === 'Tab') { close(); return; }
    if (event.ctrlKey || event.metaKey) { close(); return; }
    if (event.altKey && event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const navigation = ['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp'];
    if (event.key === 'Escape') {
      if (!opened) return;
      close();
    }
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

  /** A catalog specimen can pin a visual state while the live control retains its real focus and selection. */
  function fieldLayers(state: SelectFieldState = {}, viewport?: Rect): UiLayer[] {
    const style = resolveSelectSize(config.labelStyle);
    const bounds = fieldBounds(style);
    if (!bounds) return [];
    const clip = viewport ? intersectRects(bounds, viewport) : bounds;
    if (!clip) { fieldFills.clear(); return []; }
    const focused = !trigger.disabled && (state.focused || trigger.matches(':focus-visible'));
    const color = themeColor(trigger.disabled ? 'text-muted' : 'text');
    const { leading, trailing, labelX, labelWidth } = layoutSelectContent(bounds, !!displayed.icon, style);
    const tone = trigger.disabled ? 'disabled' : state.hovered ? 'hover' : hovered && pressed?.part === 'field' ? 'pressed'
      : hovered || opened ? 'hover' : 'surface';
    const target = themeColor(tone === 'surface' || tone === 'disabled' ? 'field-background' : tone);
    const rectangles: UiLayer['rectangles'] = [{
      type: 'rect', id: config.id, ...bounds,
      cornerRadius: Math.max(0, Math.min(config.cornerRadius ?? uiMetrics.controlRadius, bounds.width / 2, bounds.height / 2)),
      fill: { type: 'solid', color: state.hovered ? target : fieldFills.fill(config.id, tone, target) },
      shadow: focused ? 'focus' : undefined,
    }];
    const content = {
      icons: [...(displayed.icon ? [{ source: iconCatalog[displayed.icon], ...leading, color }] : []),
        { source: iconCatalog['chevron-down'], ...trailing, color }],
      labels: [layoutLabel({ text: displayed.label, font: style.font, x: labelX, y: bounds.y + bounds.height / 2, color },
        config.labelShaper?.(), labelWidth)], clip,
    };
    // Keep text and icons inside the field while allowing its halo to reach the surrounding viewport.
    return focused
      ? [{ rectangles, icons: [], labels: [], clip: viewport }, { rectangles: [], ...content }]
      : [{ rectangles, ...content }];
  }

  return {
    trigger,
    get fieldBounds() { return fieldBounds(); },
    get isOpen() { return opened; },
    get popupBounds() { return opened ? layout().panel : undefined; },
    get pointerId() { return pressed?.pointerId; },
    hit, hitPopup, close,
    clearHover(): void { hovered = false; hoveredOption = undefined; },
    update(nextValue: Value | undefined, nextBounds: SelectBounds | undefined, nextDisabled = false, nextContextKey?: unknown): void {
      // An inspector updates geometry every frame. Moving a field or its menu
      // does not change its accessible name, options, value or focus state.
      if (value === nextValue && disabled === nextDisabled && contextKey === nextContextKey && !!placement === !!nextBounds) {
        placement = nextBounds;
        if (opened) offset = layout().scroll.offset;
        return;
      }
      close();
      if (!nextBounds || nextDisabled || contextKey !== nextContextKey) {
        fieldFills.clear();
        hovered = false;
      }
      value = nextValue;
      placement = nextBounds;
      disabled = nextDisabled;
      contextKey = nextContextKey;
      sync();
    },
    handlePointer(event: PointerEvent): boolean {
      if (pressed && event.pointerId !== pressed.pointerId) return true;
      if (event.type === 'lostpointercapture' && !pressed) return false;
      const point = pointFromEvent(event);
      const bounds = fieldBounds();
      hovered = !!bounds && containsFieldPoint(bounds, point);
      const insidePopup = hitPopup(point);
      const current = opened ? layout() : undefined;
      const index = current && insidePopup ? selectOptionAt(current, point) : undefined;
      hoveredOption = index;
      if (pressed && (['pointercancel', 'lostpointercapture'].includes(event.type) || event.type === 'pointermove' && !(event.buttons & 1))) {
        if (event.type !== 'pointermove') { hovered = false; hoveredOption = undefined; }
        release(); return true;
      }
      if (pressed?.part === 'scroll' && current && (event.type === 'pointermove' || event.type === 'pointerup')) {
        offset = scrollOffsetFromThumb(current.scroll, point.y - pressed.grab!);
      } else if (index !== undefined && event.type === 'pointermove') highlight(index, false);
      if (hovered || insidePopup || pressed) surface.style.cursor = !trigger.disabled && (hovered || index !== undefined) ? 'pointer' : 'default';
      if (event.type === 'pointerdown' && (hovered || insidePopup)) {
        if (trigger.disabled || !event.isPrimary || event.button !== 0) return true;
        // Preserve the trigger's focus during menu selection and scrollbar drags.
        // A new focus goes through the browser's normal pointer action before open() transfers it.
        if (document.activeElement === trigger) event.preventDefault();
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
        if (previous.part === 'field' && onField) { if (opened) close(); else open(event.pointerType); }
        else if (previous.part === 'option' && index !== undefined && index === previous.index) commit(index);
        return true;
      }
      return hovered || insidePopup || !!pressed;
    },
    handleWheel(event: WheelEvent): boolean {
      if (!hitPopup(pointFromEvent(event))) return false;
      event.preventDefault();
      if (!event.ctrlKey && !event.metaKey) {
        const { scroll, rowHeight } = layout();
        const delta = event.deltaY * (event.deltaMode === 1 ? rowHeight : event.deltaMode === 2 ? scroll.viewport.height : 1);
        offset = clampScrollOffset(scroll.offset + delta, scroll.contentHeight, scroll.viewport.height);
      }
      return true;
    },
    fieldLayers,
    get layers(): UiLayer[] { return fieldLayers(); },
    get popupLayers(): UiLayer[] {
      if (!opened) return [];
      const style = resolveSelectSize(config.labelStyle);
      const current = layout(style);
      const shapeLabel = config.labelShaper?.();
      const visible = new Set<string>();
      const layers: UiLayer[] = [{ rectangles: [surfaceRect(`${config.id}-select-popup`, current.panel, 6, 'panel')], labels: [], icons: [] }];
      for (const { index, bounds: row } of current.rows) {
        const option = config.options[index];
        const selected = option.value === value;
        const id = `${config.id}-row-${index}`;
        visible.add(id);
        layers.push({
          ...renderListRow({
            id, bounds: row, label: option.label, icon: option.icon, style, motion: optionFills, shapeLabel,
            trailingIcon: selected ? 'check' : undefined, reserveTrailingIcon: true, trailingIconColor: themeColor('accent'),
          }, {
            pressed: pressed?.part === 'option' && pressed.index === index && hoveredOption === index,
            hovered: index === (pointerHighlight ? hoveredOption : active),
          }),
          clip: current.scroll.viewport,
        });
      }
      optionFills.retain(visible);
      if (current.scroll.thumb) layers.push({ rectangles: [{ type: 'rect', id: `${config.id}-scrollbar`, ...current.scroll.thumb,
        cornerRadius: 2, fill: { type: 'solid', color: themeColor('text-muted') } }], labels: [], icons: [] });
      return layers;
    },
    destroy(): void { events.abort(); release(); fieldFills.clear(); optionFills.clear(); semantic.remove(); },
  };
}
