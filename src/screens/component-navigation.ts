import type { Point, Rect } from '../core/geometry.ts';
import type { Motion } from '../core/motion.ts';
import type { IconId } from '../icons/index.ts';
import { fontMetricsRevision } from '../text-metrics.ts';
import type { TextLabel, UiIcon, UiOverlay, UiRect } from '../ui.ts';
import { containsPoint } from '../ui/action-toolbar-layout.ts';
import { ACCORDION_CONTENT_RADIUS, ACCORDION_PANEL_RADIUS, insetAccordionPanel } from '../ui/accordion-layout.ts';
import { createInteractionFills } from '../ui/interaction-fill.ts';
import { renderListRow } from '../ui/list-row.ts';
import { resolveListRowSize } from '../ui/list-row-layout.ts';
import { metricsRevision, uiMetrics } from '../ui/metrics.ts';
import { surfaceRect, UI_MUTED_COLOR } from '../ui/panel.ts';
import { createSelect } from '../ui/select.ts';
import { renderToolbarButton, renderToolbarPanel } from '../ui/toolbar-paint.ts';
import { inspectorLabelStyle, typographyRevision } from '../ui/typography.ts';

export const componentPageNames = {
  typography: 'Typography', button: 'Button', select: 'Select', accordion: 'Accordion', 'numeric-field': 'Numeric Field',
} as const;
export type ComponentPage = keyof typeof componentPageNames;
const pages = Object.keys(componentPageNames) as ComponentPage[];
const pageIcons: Record<ComponentPage, IconId> = {
  typography: 'case-sensitive', button: 'square-mouse-pointer', select: 'chevrons-up-down',
  accordion: 'list-collapse', 'numeric-field': 'hash',
};

function layoutNavigation(pane: Rect) {
  const inner = insetAccordionPanel(pane);
  const headerHeight = Math.min(32, inner.height);
  const height = Math.max(0, inner.height - headerHeight);
  const gap = Math.min(4, height / Math.max(1, pages.length - 1));
  const style = resolveListRowSize(inspectorLabelStyle);
  const rowHeight = Math.min(style.height, Math.max(0, (height - gap * (pages.length - 1)) / pages.length));
  return {
    pane, style,
    heading: { x: inner.x + style.paddingX, y: inner.y + headerHeight / 2 },
    rows: pages.map((page, index) => ({ page, bounds: {
      x: inner.x, y: inner.y + headerHeight + index * (rowHeight + gap),
      width: inner.width, height: rowHeight,
    } })),
  };
}

/** A floating catalog list becomes a single current-page picker in narrow workspaces. */
export function createComponentNavigation(surface: HTMLElement, select: (page: ComponentPage) => void, motion?: Motion) {
  const events = new AbortController();
  const fills = createInteractionFills(motion);
  const nav = document.createElement('nav');
  nav.setAttribute('aria-label', 'Component catalog');
  nav.style.cssText = 'position:absolute;pointer-events:auto;z-index:3';
  nav.hidden = true;
  const buttons = new Map<ComponentPage, HTMLButtonElement>();
  let currentPage: ComponentPage = 'button';
  let layout: ReturnType<typeof layoutNavigation> | undefined;
  let placement: Rect | undefined;
  let popupViewport: Rect = { x: 0, y: 0, width: 0, height: 0 };
  let compact = false;
  let pickerHovered = false;
  let layoutKey = '';
  let released: { pointerId: number; clientX: number; clientY: number } | undefined;
  for (const [index, page] of pages.entries()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = `component-page-${page}`;
    button.textContent = componentPageNames[page];
    button.disabled = true;
    button.style.cssText = 'position:absolute;margin:0;padding:0;border:0;opacity:0;cursor:pointer';
    button.addEventListener('click', () => { if (!button.disabled) select(page); }, { signal: events.signal });
    button.addEventListener('keydown', (event) => {
      if (button.disabled || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
      if ([' ', 'PageDown', 'PageUp'].includes(event.key)) { event.stopPropagation(); return; }
      const target = event.key === 'Home' ? 0 : event.key === 'End' ? pages.length - 1
        : ['ArrowLeft', 'ArrowUp'].includes(event.key) ? Math.max(0, index - 1)
        : ['ArrowRight', 'ArrowDown'].includes(event.key) ? Math.min(pages.length - 1, index + 1) : undefined;
      if (target === undefined) return;
      event.preventDefault(); event.stopPropagation();
      buttons.get(pages[target])!.focus({ preventScroll: true });
    }, { signal: events.signal });
    buttons.set(page, button);
    nav.append(button);
  }
  surface.append(nav);
  const picker = createSelect(surface, {
    id: 'component-page-picker', label: 'Component', semanticParent: nav, labelStyle: inspectorLabelStyle,
    options: pages.map((page) => ({ value: page, label: componentPageNames[page], icon: pageIcons[page] })),
    popupViewport: () => popupViewport, motion, onChange: select,
  });
  const popupHit = document.createElement('div');
  popupHit.setAttribute('aria-hidden', 'true');
  popupHit.style.cssText = 'position:absolute;pointer-events:auto;touch-action:none';
  popupHit.hidden = true;
  nav.append(popupHit);
  function syncPopupHit() {
    const bounds = compact && placement ? picker.popupBounds : undefined;
    popupHit.hidden = !bounds;
    if (bounds && placement) Object.assign(popupHit.style, {
      left: `${bounds.x - placement.x}px`, top: `${bounds.y - placement.y}px`, width: `${bounds.width}px`, height: `${bounds.height}px`,
    });
  }
  function pointFromEvent(event: MouseEvent): Point {
    const bounds = surface.getBoundingClientRect();
    return { x: (event.clientX - bounds.left) * surface.clientWidth / bounds.width,
      y: (event.clientY - bounds.top) * surface.clientHeight / bounds.height };
  }
  function pointer(event: PointerEvent) {
    if (event.type === 'pointerdown') released = undefined;
    if (!placement) return;
    const point = pointFromEvent(event);
    if (!compact) {
      if (containsPoint(placement, point)) event.stopImmediatePropagation();
      return;
    }
    pickerHovered = containsPoint(placement, point);
    const captured = picker.pointerId !== undefined;
    if (!captured && !picker.hit(point)) {
      picker.clearHover();
      if (event.type === 'pointerdown' && picker.isOpen) { picker.close(); syncPopupHit(); }
      return;
    }
    if (captured && event.type === 'pointerup') released = {
      pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY,
    };
    if (picker.handlePointer(event)) { event.stopImmediatePropagation(); syncPopupHit(); }
  }
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    surface.addEventListener(type, pointer, { capture: true, signal: events.signal });
  }
  surface.addEventListener('click', (event) => {
    if (!released || !event.detail) return;
    const sameGesture = event.pointerId === released.pointerId
      || Math.abs(event.clientX - released.clientX) <= 1 && Math.abs(event.clientY - released.clientY) <= 1;
    released = undefined;
    if (sameGesture) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, { capture: true, signal: events.signal });
  surface.addEventListener('wheel', (event) => {
    if (!placement) return;
    if (compact && picker.handleWheel(event) || containsPoint(placement, pointFromEvent(event))) {
      event.preventDefault(); event.stopImmediatePropagation();
    } else if (picker.isOpen) picker.close();
    syncPopupHit();
  }, { capture: true, passive: false, signal: events.signal });
  surface.addEventListener('pointerleave', () => { pickerHovered = false; picker.clearHover(); }, { signal: events.signal });
  window.addEventListener('blur', () => { pickerHovered = false; }, { signal: events.signal });
  for (const type of ['keydown', 'pointerdown', 'blur'] as const) window.addEventListener(type, syncPopupHit, { signal: events.signal });
  picker.trigger.addEventListener('click', syncPopupHit, { signal: events.signal });
  picker.trigger.addEventListener('blur', syncPopupHit, { signal: events.signal });

  return {
    update(bounds: Rect, page: ComponentPage, active: boolean, nextCompact = false, viewport?: Rect): void {
      const nextViewport = viewport ?? { x: 0, y: 0, width: surface.clientWidth, height: surface.clientHeight };
      const key = [bounds.x, bounds.y, bounds.width, bounds.height, page, active, nextCompact,
        nextViewport.x, nextViewport.y, nextViewport.width, nextViewport.height,
        typographyRevision(), fontMetricsRevision, metricsRevision()].join(',');
      if (key === layoutKey) return;
      layoutKey = key;
      const transferFocus = compact !== nextCompact && nav.contains(document.activeElement);
      currentPage = page;
      compact = nextCompact;
      popupViewport = nextViewport;
      const visible = active && bounds.width > 0 && bounds.height > 0;
      placement = visible ? bounds : undefined;
      nav.hidden = !visible;
      nav.inert = !visible;
      nav.style.touchAction = compact ? 'none' : 'auto';
      for (const [id, button] of buttons) {
        button.hidden = compact;
        button.disabled = !visible || compact;
        button.setAttribute('aria-current', id === page ? 'page' : 'false');
      }
      picker.update(page, visible && compact ? bounds : undefined, !visible || !compact);
      layout = visible && !compact ? layoutNavigation(bounds) : undefined;
      if (!visible || compact) fills.clear();
      if (!visible || transferFocus || !compact) pickerHovered = false;
      if (!visible) released = undefined;
      if (visible) Object.assign(nav.style, { left: `${bounds.x}px`, top: `${bounds.y}px`, width: `${bounds.width}px`, height: `${bounds.height}px` });
      for (const { page: id, bounds: row } of layout?.rows ?? []) {
        const button = buttons.get(id)!;
        button.disabled = row.width <= 0 || row.height <= 0;
        Object.assign(button.style, { left: `${row.x - bounds.x}px`, top: `${row.y - bounds.y}px`,
          width: `${row.width}px`, height: `${row.height}px` });
      }
      syncPopupHit();
      if (visible && transferFocus) (compact ? picker.trigger : buttons.get(page)!).focus({ preventScroll: true });
    },
    get overlay(): UiOverlay {
      if (!placement) return { rectangles: [], labels: [], icons: [] };
      syncPopupHit();
      if (compact) {
        const cornerRadius = Math.min(uiMetrics.toolbarRadius, placement.width / 2, placement.height / 2);
        const feedback = renderToolbarButton({
          id: 'component-page-picker-highlight', bounds: placement, cornerRadius, motion: fills,
        }, {
          hovered: pickerHovered || picker.isOpen,
          pressed: pickerHovered && picker.pointerId !== undefined || picker.trigger.matches(':active'),
          focused: picker.trigger.matches(':focus-visible'),
        });
        return {
          rectangles: [renderToolbarPanel('component-page-picker', { ...placement, cornerRadius }), ...feedback.rectangles],
          labels: [], icons: [], layers: [
            ...picker.layers.map((layer) => ({ ...layer, rectangles: [] })), ...picker.popupLayers,
          ],
        };
      }
      const rectangles: UiRect[] = [];
      const labels: TextLabel[] = [{ text: 'Components', font: inspectorLabelStyle.font, ...layout!.heading, color: UI_MUTED_COLOR }];
      const icons: UiIcon[] = [];
      for (const { page, bounds } of layout!.rows) {
        const button = buttons.get(page)!;
        const row = renderListRow({
          id: `component-nav-${page}`, bounds, label: componentPageNames[page], icon: pageIcons[page],
          style: layout!.style, motion: fills, cornerRadius: ACCORDION_CONTENT_RADIUS,
        }, {
          selected: page === currentPage, pressed: button.matches(':active'),
          hovered: button.matches(':hover'), focused: button.matches(':focus-visible'), disabled: button.disabled,
        });
        rectangles.push(...row.rectangles);
        labels.push(...row.labels);
        icons.push(...row.icons);
      }
      return { rectangles: [surfaceRect('component-navigation', placement,
        Math.min(ACCORDION_PANEL_RADIUS, placement.width / 2, placement.height / 2), 'panel')], labels: [], icons: [],
        layers: [{ rectangles, labels, icons, clip: placement }] };
    },
    destroy(): void { fills.clear(); events.abort(); picker.destroy(); nav.remove(); },
  };
}
