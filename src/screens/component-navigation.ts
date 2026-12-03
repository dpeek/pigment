import type { Rect } from '../core/geometry.ts';
import type { Motion } from '../core/motion.ts';
import { componentNavRows } from '../app-layout.ts';
import { fontMetricsRevision, measureFontBox } from '../text-metrics.ts';
import { themeColor } from '../theme.ts';
import type { TextLabel, UiOverlay, UiRect } from '../ui.ts';
import { focusOutline } from '../ui/focus-ring.ts';
import { createInteractionFills } from '../ui/interaction-fill.ts';
import { surfaceRect } from '../ui/panel.ts';
import { fitLabel, measureText } from '../ui/text.ts';
import { inspectorLabelStyle, resolveTextStyle, typographyRevision } from '../ui/typography.ts';

export const componentPageNames = {
  typography: 'Typography', button: 'Button', select: 'Select', accordion: 'Accordion', 'numeric-field': 'Numeric Field',
} as const;
export type ComponentPage = keyof typeof componentPageNames;
const pages = Object.keys(componentPageNames) as ComponentPage[];

function layoutNavigation(pane: Rect, horizontal: boolean) {
  const insetX = Math.min(8, pane.width / 12), insetY = Math.min(8, pane.height / 8);
  const width = pane.width - insetX * 2, height = pane.height - insetY * 2;
  const gap = Math.min(4, (horizontal ? width : height) / pages.length);
  const rowCount = horizontal ? componentNavRows(pane.width) : pages.length;
  const columnCount = Math.ceil(pages.length / rowCount);
  let font = resolveTextStyle('body').font;
  let widths = [width];
  let textInset = Math.min(8, width / 8);
  if (horizontal) {
    const available = Math.max(0, width - gap * (columnCount - 1));
    const measureLabels = (font: string) => Array.from({ length: columnCount }, (_, column) => Math.max(
      ...pages.filter((_, index) => index % columnCount === column).map((page) => measureText(componentPageNames[page], font))));
    const sum = (widths: number[]) => widths.reduce((total, width) => total + width, 0);
    let labels = measureLabels(font);
    if (sum(labels) + 16 * columnCount > available) {
      font = inspectorLabelStyle.font;
      labels = measureLabels(font);
    }
    const total = sum(labels);
    const extra = Math.max(0, available - total) / columnCount;
    textInset = Math.min(8, extra / 2);
    widths = labels.map((label) => total > available ? label * available / total : label + extra);
  }
  const capHeight = measureFontBox(font).capHeight;
  const naturalHeight = Math.max(32, Math.ceil(capHeight) + 16);
  const availableRowHeight = Math.max(0, (height - gap * (rowCount - 1)) / rowCount);
  const rowHeight = horizontal ? availableRowHeight : Math.min(naturalHeight, availableRowHeight);
  const rows = pages.map((page, index) => {
    const column = index % columnCount, rowWidth = widths[column];
    const x = pane.x + insetX + widths.slice(0, column).reduce((left, w) => left + w + gap, 0);
    const y = pane.y + insetY + Math.floor(index / columnCount) * (rowHeight + gap);
    const bounds = { x, y, width: rowWidth, height: rowHeight };
    const label: TextLabel = { text: rowHeight >= capHeight ? fitLabel(componentPageNames[page], rowWidth - 2 * textInset, font) : '',
      font, x: x + (horizontal ? rowWidth / 2 : textInset), y: y + rowHeight / 2,
      align: horizontal ? 'center' : 'left', color: themeColor('text') };
    return { page, bounds, label };
  });
  return { pane, rows, verticalStep: rowCount === 1 ? 1 : columnCount };
}

/** Native navigation and GPU labels share the pane's full-surface coordinates. */
export function createComponentNavigation(surface: HTMLElement, select: (page: ComponentPage) => void, motion?: Motion) {
  const events = new AbortController();
  const fills = createInteractionFills(motion);
  const nav = document.createElement('nav');
  nav.setAttribute('aria-label', 'Component catalog');
  nav.style.cssText = 'position:absolute;overflow:clip;pointer-events:auto';
  nav.hidden = true;
  const buttons = new Map<ComponentPage, HTMLButtonElement>();
  let currentPage: ComponentPage = 'button';
  let layout: ReturnType<typeof layoutNavigation> | undefined;
  let layoutKey = '';
  for (const [index, page] of pages.entries()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = `component-page-${page}`;
    button.textContent = componentPageNames[page];
    button.disabled = true;
    button.style.cssText = 'position:absolute;margin:0;padding:0;border:0;opacity:0;cursor:pointer';
    button.addEventListener('click', () => { if (!button.disabled) select(page); }, { signal: events.signal });
    button.addEventListener('keydown', (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
      if ([' ', 'PageDown', 'PageUp'].includes(event.key)) { event.stopPropagation(); return; }
      let target: number;
      switch (event.key) {
        case 'ArrowLeft': target = Math.max(0, index - 1); break;
        case 'ArrowRight': target = Math.min(pages.length - 1, index + 1); break;
        case 'ArrowUp': target = Math.max(0, index - (layout?.verticalStep ?? 1)); break;
        case 'ArrowDown': target = Math.min(pages.length - 1, index + (layout?.verticalStep ?? 1)); break;
        case 'Home': target = 0; break;
        case 'End': target = pages.length - 1; break;
        default: return;
      }
      event.preventDefault();
      buttons.get(pages[target])!.focus({ preventScroll: true });
    }, { signal: events.signal });
    buttons.set(page, button);
    nav.append(button);
  }
  nav.addEventListener('wheel', (event) => event.stopPropagation(), { signal: events.signal, passive: true });
  surface.append(nav);

  return {
    update(bounds: Rect, page: ComponentPage, active: boolean, horizontal = false): void {
      const key = [bounds.x, bounds.y, bounds.width, bounds.height, page, active, horizontal, typographyRevision(), fontMetricsRevision].join(',');
      if (key === layoutKey) return;
      layoutKey = key;
      currentPage = page;
      const visible = active && bounds.width > 0 && bounds.height > 0;
      nav.hidden = !visible;
      nav.inert = !visible;
      for (const [id, button] of buttons) {
        button.disabled = !visible;
        button.setAttribute('aria-current', id === page ? 'page' : 'false');
      }
      layout = visible ? layoutNavigation(bounds, horizontal) : undefined;
      if (!layout) { fills.clear(); return; }
      Object.assign(nav.style, { left: `${bounds.x}px`, top: `${bounds.y}px`, width: `${bounds.width}px`, height: `${bounds.height}px` });
      for (const { page: id, bounds: row } of layout.rows) {
        Object.assign(buttons.get(id)!.style, { left: `${row.x - bounds.x}px`, top: `${row.y - bounds.y}px`,
          width: `${row.width}px`, height: `${row.height}px` });
      }
    },
    get overlay(): UiOverlay {
      if (!layout) return { rectangles: [], labels: [], icons: [] };
      const rectangles: UiRect[] = [surfaceRect('component-navigation', layout.pane, 0)];
      const labels: TextLabel[] = [];
      for (const { page, bounds, label } of layout.rows) {
        const button = buttons.get(page)!;
        const tone = page === currentPage ? 'accent' : button.matches(':active') ? 'pressed'
          : button.matches(':hover') ? 'hover' : 'surface';
        rectangles.push({ type: 'rect', id: `component-nav-${page}`, ...bounds, cornerRadius: 4,
          fill: { type: 'solid', color: fills.fill(page, tone, themeColor(tone)) } });
        if (button.matches(':focus-visible')) rectangles.push(focusOutline(`component-nav-${page}-focus`, bounds, 4));
        if (label.text) labels.push(label);
      }
      return { rectangles, labels, icons: [], clip: layout.pane };
    },
    destroy(): void { fills.clear(); events.abort(); nav.remove(); },
  };
}
