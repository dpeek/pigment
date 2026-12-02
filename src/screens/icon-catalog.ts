import type { Scene } from '../scene';
import type { UiIcon, TextLabel, UiOverlay } from '../ui';
import { iconIds } from '../icons';
import type { IconId } from '../icons';
import { renderIconTile } from '../ui/icon-tile';
import { layoutIconCatalog } from './icon-catalog-layout';
import { themeColor } from '../theme.ts';

const BACKGROUND = themeColor('canvas-background');
const TEXT = themeColor('text');

/** Native card hit areas share the layout used to render each editable catalog icon. */
export function createIconCatalog(
  surface: HTMLElement, openIcon: (id: IconId) => void, icons: readonly IconId[] = iconIds,
) {
  const events = new AbortController();
  const scene: Scene = { background: { type: 'solid', color: BACKGROUND }, children: [] };
  let active = false;
  let offset = 0;
  let hovered: IconId | undefined;
  let focused: IconId | undefined;
  const buttons = new Map<IconId, HTMLButtonElement>();
  const list = document.createElement('ul');
  list.setAttribute('aria-label', 'Icons');
  // Unlike overflow:hidden, clip never lets native focus scroll this independently
  // of the GPU layout. Focus reveals a card by updating our shared scroll offset.
  list.style.cssText = 'position:absolute;margin:0;padding:0;list-style:none;overflow:clip;clip-path:inset(0);pointer-events:none';
  for (const icon of icons) {
    const item = document.createElement('li');
    item.dataset.iconId = icon;
    const button = document.createElement('button');
    button.id = `catalog-icon-${icon}`;
    button.type = 'button';
    button.disabled = true;
    button.setAttribute('aria-label', `Edit ${icon}`);
    button.style.cssText = 'position:absolute;border:0;padding:0;margin:0;background:transparent;color:transparent;outline:none;border-radius:12px;cursor:pointer;pointer-events:auto;touch-action:none';
    const label = document.createElement('span');
    label.className = 'visually-hidden';
    label.textContent = icon;
    button.append(label);
    item.append(button);
    list.append(item);
    buttons.set(icon, button);
    button.addEventListener('click', () => { if (active) openIcon(icon); }, { signal: events.signal });
    button.addEventListener('pointerenter', () => { if (active) hovered = icon; }, { signal: events.signal });
    button.addEventListener('pointerleave', () => { if (hovered === icon) hovered = undefined; }, { signal: events.signal });
    button.addEventListener('focus', () => {
      if (!active) return;
      focused = icon;
      const current = currentLayout();
      const cell = current.cells[icons.indexOf(icon)];
      const viewport = current.scroll.viewport;
      if (cell.bounds.y < viewport.y) offset += cell.bounds.y - viewport.y;
      else if (cell.bounds.y + cell.bounds.height > viewport.y + viewport.height) {
        offset += cell.bounds.y + cell.bounds.height - viewport.y - viewport.height;
      }
      currentLayout();
    }, { signal: events.signal });
    button.addEventListener('blur', () => { if (focused === icon) focused = undefined; }, { signal: events.signal });
  }
  surface.append(list);

  let layoutKey = '';
  function currentLayout() {
    const result = layoutIconCatalog(surface.clientWidth, surface.clientHeight, icons.length, offset);
    offset = result.scroll.offset;
    surface.dataset.scrollOffset = String(offset);
    surface.dataset.columns = String(result.columns);
    const key = `${surface.clientWidth},${surface.clientHeight},${offset}`;
    if (key !== layoutKey) {
      layoutKey = key;
      const viewport = result.scroll.viewport;
      list.style.left = `${viewport.x}px`;
      list.style.top = `${viewport.y}px`;
      list.style.width = `${viewport.width}px`;
      list.style.height = `${viewport.height}px`;
      for (const cell of result.cells) {
        const button = buttons.get(icons[cell.index])!;
        button.style.left = `${cell.bounds.x - viewport.x}px`;
        button.style.top = `${cell.bounds.y - viewport.y}px`;
        button.style.width = `${cell.bounds.width}px`;
        button.style.height = `${cell.bounds.height}px`;
      }
    }
    return result;
  }

  surface.addEventListener('pointerdown', (event) => {
    if (active && event.button === 0 && !(event.target instanceof Element && event.target.closest('button'))) {
      surface.focus({ preventScroll: true });
    }
  }, { signal: events.signal });
  surface.addEventListener('wheel', (event) => {
    if (!active) return;
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) return;
    const current = currentLayout();
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? current.scroll.viewport.height : 1;
    offset += event.deltaY * unit;
    currentLayout();
  }, { signal: events.signal, passive: false });
  surface.addEventListener('keydown', (event) => {
    if (!active || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const current = currentLayout();
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    if (button && event.key === ' ') return; // Keep native Space activation.
    if (button && focused && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
      const index = icons.indexOf(focused);
      const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1
        : event.key === 'ArrowUp' ? -current.columns : current.columns;
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? icons.length - 1
        : Math.max(0, Math.min(icons.length - 1, index + step));
      event.preventDefault();
      buttons.get(icons[next])?.focus({ preventScroll: true });
      return;
    }
    const page = Math.max(1, current.scroll.viewport.height - 40);
    if (event.key === 'Home') offset = 0;
    else if (event.key === 'End') offset = current.scroll.maximum;
    else if (event.key === 'PageDown' || event.key === ' ' && !event.shiftKey) offset += page;
    else if (event.key === 'PageUp' || event.key === ' ' && event.shiftKey) offset -= page;
    else if (event.key === 'ArrowDown') offset += 40;
    else if (event.key === 'ArrowUp') offset -= 40;
    else return;
    event.preventDefault();
    currentLayout();
  }, { signal: events.signal });

  return {
    scene,
    get overlay(): UiOverlay {
      const current = currentLayout();
      const rectangles: UiOverlay['rectangles'][number][] = [];
      const renderedIcons: UiIcon[] = [];
      const labels: TextLabel[] = [];
      for (const cell of current.cells) {
        if (cell.bounds.y + cell.bounds.height <= current.scroll.viewport.y || cell.bounds.y >= surface.clientHeight) continue;
        const icon = icons[cell.index];
        const keyboardFocus = focused === icon && buttons.get(icon)?.matches(':focus-visible');
        const tile = renderIconTile(icon, cell, {
          id: `catalog-${icon}`, hovered: hovered === icon, focused: keyboardFocus,
        });
        rectangles.push(...tile.rectangles);
        renderedIcons.push(...tile.icons);
        labels.push(...tile.labels);
      }
      const thumb = current.scroll.thumb;
      return { rectangles, icons: renderedIcons, labels, clip: current.scroll.viewport,
        layers: thumb ? [{ rectangles: [{ type: 'rect', id: 'catalog-scrollbar', ...thumb, cornerRadius: 2,
          fill: { type: 'solid', color: { ...TEXT, a: TEXT.a * 0.25 } } }], icons: [], labels: [] }] : [],
      };
    },
    setActive(next: boolean) {
      active = next;
      for (const button of buttons.values()) button.disabled = !active;
      if (!active) { hovered = undefined; focused = undefined; }
      else currentLayout();
    },
    destroy() { events.abort(); list.remove(); },
  };
}
