import { componentPreviewContent } from '../app-layout.ts';
import { intersectRects, type Rect } from '../core/geometry.ts';
import type { Motion } from '../core/motion.ts';
import { themeColor } from '../theme.ts';
import type { UiLayer, UiOverlay, UiRect } from '../ui.ts';
import { focusOutline } from '../ui/focus-ring.ts';
import { layoutListRowContent, resolveListRowSize } from '../ui/list-row-layout.ts';
import { clampScrollOffset, layoutScrollContainer, scrollTrackWidth } from '../ui/scroll-container.ts';
import { fitLabel, measureText } from '../ui/text.ts';
import { createPreviewScroller } from './preview-scroller.ts';
import { positionPreviewElement } from './preview-selects.ts';

const id = 'select-v2-sample';
const values = ['Thin', 'Extra Light', 'Light', 'Regular', 'Medium', 'Semibold', 'Bold', 'Extra Bold', 'Black'] as const;
const initialSelection = values.indexOf('Regular');
const maxVisibleRows = 7;
const expansionDuration = 160;
const lensTravelDuration = 150;
const menuPadding = 4;

/** The trigger and choices share one glass surface whose height reveals the list. */
export function createExpandingSelectPreview(surface: HTMLElement, viewportBounds: () => Rect, motion?: Motion) {
  const events = new AbortController();
  const { signal } = events;
  const progress = motion?.scalar(0);
  const alignment = motion?.scalar(initialSelection);
  const lensPosition = motion?.scalar(initialSelection);
  const scroller = createPreviewScroller('select-v2-preview-scroll', 'Select V2 preview');
  const { element } = scroller;
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.id = id;
  trigger.style.cssText = 'position:absolute;opacity:0;cursor:pointer';
  trigger.setAttribute('role', 'combobox');
  trigger.setAttribute('aria-label', 'Font weight');
  trigger.setAttribute('aria-expanded', 'false');

  const list = document.createElement('div');
  list.id = `${id}-listbox`;
  list.style.cssText = 'position:absolute;overflow:hidden;overscroll-behavior:contain;overflow-anchor:none;cursor:pointer;user-select:none;scrollbar-width:thin;scrollbar-color:var(--theme-border) transparent';
  list.tabIndex = -1;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Font weight');
  list.hidden = true;
  trigger.setAttribute('aria-controls', list.id);
  const backgroundHit = document.createElement('div');
  backgroundHit.id = `${id}-background-hit`;
  backgroundHit.setAttribute('aria-hidden', 'true');
  backgroundHit.style.position = 'absolute';
  backgroundHit.hidden = true;

  let selected = initialSelection;
  let highlighted = selected;
  let openingSelection = selected;
  let paintedAlignment = selected;
  let open = false;
  let keyboardPadding = false;
  let nativeScroll = false;
  let keyboardNavigation = false;
  const options = values.map((label, index) => {
    const option = document.createElement('div');
    option.id = `${id}-option-${index}`;
    option.setAttribute('role', 'option');
    option.textContent = label;
    option.style.cssText = 'position:absolute;left:0;right:0;opacity:0';
    option.addEventListener('pointermove', (event) => {
      if (open && event.pointerType !== 'touch') moveLens(index, false);
    }, { signal });
    option.addEventListener('click', () => { if (open) commit(index); }, { signal });
    list.append(option);
    return option;
  });
  const listExtent = document.createElement('div');
  listExtent.setAttribute('aria-hidden', 'true');
  listExtent.style.cssText = 'position:absolute;top:0;left:0;width:1px;pointer-events:none';
  list.append(listExtent);
  element.append(trigger, backgroundHit, list);
  surface.append(element);

  function syncSelection() {
    trigger.textContent = values[selected];
    options.forEach((option, index) => option.setAttribute('aria-selected', String(index === selected)));
  }
  function highlight(index: number) {
    highlighted = Math.max(0, Math.min(options.length - 1, index));
    trigger.setAttribute('aria-activedescendant', options[highlighted].id);
  }
  function moveLens(index: number, keyboard: boolean) {
    if (highlighted === index && keyboardNavigation === keyboard) return;
    highlight(index);
    if (keyboard) {
      if (!keyboardNavigation) alignment?.to(paintedAlignment, 0);
      alignment?.to(highlighted, lensTravelDuration);
      keyboardPadding = true;
    } else {
      releaseKeyboard();
      lensPosition?.to(highlighted, lensTravelDuration);
    }
    keyboardNavigation = keyboard;
  }
  function releaseKeyboard() {
    if (!keyboardNavigation) return;
    alignment?.to(paintedAlignment, 0);
    lensPosition?.to(paintedAlignment, 0);
    keyboardNavigation = false;
  }
  function setOpen(next: boolean, duration = expansionDuration) {
    if (next && !progress?.value) {
      openingSelection = selected;
      keyboardPadding = false;
    }
    // Collapse from the displayed scroll position, bringing the chosen row back to the trigger.
    releaseKeyboard();
    if (!next) alignment?.to(paintedAlignment, 0);
    alignment?.to(selected, duration);
    open = next;
    nativeScroll = false;
    progress?.to(Number(next), duration);
    trigger.setAttribute('aria-expanded', String(next));
    list.hidden = backgroundHit.hidden = !next;
    if (next) {
      highlight(selected);
      lensPosition?.to(selected, 0);
    } else trigger.removeAttribute('aria-activedescendant');
  }
  function commit(index: number) {
    selected = index;
    syncSelection();
    setOpen(false);
    trigger.focus({ preventScroll: true });
  }

  syncSelection();
  trigger.addEventListener('click', () => {
    trigger.focus({ preventScroll: true });
    setOpen(!open);
  }, { signal });
  trigger.addEventListener('blur', () => { if (open) setOpen(false); }, { signal });
  // Pointer interaction with the list keeps keyboard focus on the combobox.
  list.addEventListener('mousedown', (event) => event.preventDefault(), { signal });
  backgroundHit.addEventListener('mousedown', (event) => event.preventDefault(), { signal });
  function resumeNativeScroll() {
    if (!keyboardNavigation) return;
    releaseKeyboard();
    highlight(Math.round(paintedAlignment));
    lensPosition?.to(highlighted, lensTravelDuration);
  }
  list.addEventListener('wheel', resumeNativeScroll, { passive: true, signal });
  list.addEventListener('pointerdown', resumeNativeScroll, { signal });
  window.addEventListener('pointerdown', (event) => {
    if (!open) return;
    const path = event.composedPath();
    if (!path.includes(trigger) && !path.includes(list) && !path.includes(backgroundHit)) setOpen(false);
  }, { capture: true, signal });
  window.addEventListener('blur', () => { if (open) setOpen(false); }, { signal });
  trigger.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const { key } = event;
    if (key === 'Escape' && open) setOpen(false);
    else if ((key === 'Enter' || key === ' ') && open) commit(highlighted);
    else if (key === 'Home' || key === 'End' || key === 'ArrowDown' || key === 'ArrowUp') {
      const wasOpen = open;
      if (!open) setOpen(true);
      let index = highlighted;
      if (key === 'Home') index = 0;
      else if (key === 'End') index = options.length - 1;
      else if (wasOpen) index += key === 'ArrowDown' ? 1 : -1;
      moveLens(index, true);
    } else return;
    event.preventDefault();
  }, { signal });

  function current() {
    const pane = scroller.viewport(viewportBounds());
    const { left, margin, width } = componentPreviewContent(pane);
    const style = resolveListRowSize();
    const rowHeight = style.height;
    trigger.disabled = width <= 0 || pane.height <= 0;
    if (trigger.disabled && open) setOpen(false, 0);
    const expansion = progress?.value ?? Number(open);
    const padding = Math.min(menuPadding, margin) * expansion;
    const paddedWidth = (label: string) => Math.ceil(measureText(label, style.font) + 2 * style.paddingX);
    const closedWidth = Math.min(width, paddedWidth(values[selected]));
    const widest = Math.max(...values.map(paddedWidth));
    const openWidth = Math.min(width, widest + scrollTrackWidth);
    const fieldWidth = closedWidth + (openWidth - closedWidth) * expansion;
    const available = Math.max(0, Math.floor(pane.height - 2 * margin - rowHeight));
    const extraHeight = (maxVisibleRows - 1) * rowHeight;
    // Reserve space above the resting trigger so an interior selection can open in both directions.
    const roomAbove = Math.min(extraHeight / 2, Math.floor(available / 2));
    const before = Math.min(openingSelection * rowHeight, roomAbove);
    const after = Math.min((options.length - 1 - openingSelection) * rowHeight, available - roomAbove, extraHeight - before);
    const above = before * expansion;
    const below = after * expansion;
    const fieldTop = margin + roomAbove;
    const scroll = layoutScrollContainer(pane, fieldTop + rowHeight + margin, element.scrollTop);
    scroller.update(scroll);
    surface.dataset.scrollOffset = String(scroll.offset);

    const field = { x: left, y: pane.y + fieldTop - scroll.offset, width: fieldWidth, height: rowHeight };
    const listViewport = { ...field, y: field.y - above, height: rowHeight + above + below };
    const origin = { ...pane, y: pane.y - scroll.offset };
    positionPreviewElement(trigger, field, origin);
    positionPreviewElement(list, listViewport, origin);
    const overlay: UiOverlay & { layers: UiLayer[] } = { rectangles: [], icons: [], labels: [], layers: [], clip: pane };
    if (trigger.disabled) return { scroll, overlay };

    const radius = Math.min(rowHeight / 2, fieldWidth / 2);
    function renderGlass(bounds: Rect, labels: UiLayer['labels'] = []): UiLayer {
      const background = { x: bounds.x - padding, y: bounds.y - padding,
        width: bounds.width + 2 * padding, height: bounds.height + 2 * padding };
      const cornerRadius = radius + padding;
      if (open) positionPreviewElement(backgroundHit, background, origin);
      const glass: UiRect = { type: 'rect', id, ...background, cornerRadius,
        fill: { type: 'liquid-glass', profile: 'lens', color: themeColor('surface'), lens: { rim: 0.4 } },
        shadow: 'glass' };
      const rectangles = trigger.matches(':focus-visible') ? [glass, focusOutline(`${id}-focus`, background, cornerRadius)] : [glass];
      return { rectangles, icons: [], labels, clip: pane };
    }
    const color = themeColor('text');
    const settled = open && expansion === 1;
    list.style.overflowY = settled ? 'auto' : 'hidden';
    const rowWidth = open ? Math.min(fieldWidth, list.clientWidth) : fieldWidth;
    const { labelX, labelWidth } = layoutListRowContent({ ...field, width: rowWidth }, {}, style);
    const label = (index: number, y: number) => ({ text: fitLabel(values[index], labelWidth, style.font),
      x: labelX, y: y + rowHeight / 2, font: style.font, color });
    if (!open && expansion === 0) {
      overlay.layers.push(renderGlass(field, [label(selected, field.y)]));
      paintedAlignment = selected;
      return { scroll, overlay };
    }

    // Space at both ends lets the first and last rows reach the trigger's height.
    const leadingSpace = keyboardPadding ? above : 0;
    const trailingSpace = keyboardPadding ? below : 0;
    const rowsHeight = options.length * rowHeight;
    const contentHeight = leadingSpace + rowsHeight + trailingSpace;
    listExtent.style.height = `${contentHeight}px`;
    options.forEach((option, index) => {
      option.style.top = `${leadingSpace + rowHeight * index}px`;
      option.style.height = `${rowHeight}px`;
    });
    const alignedRow = alignment?.value ?? (keyboardNavigation ? highlighted : selected);
    const requestedOffset = nativeScroll && settled && !keyboardNavigation ? list.scrollTop : alignedRow * rowHeight - above + leadingSpace;
    const scrollTop = clampScrollOffset(requestedOffset, contentHeight, listViewport.height);
    if (open && list.scrollTop !== scrollTop) list.scrollTop = scrollTop;
    // Use the actual native offset while the list can be scrolled by the browser.
    const offset = (settled && !keyboardNavigation ? list.scrollTop : scrollTop) - leadingSpace;
    nativeScroll = settled;
    paintedAlignment = (offset + above) / rowHeight;

    // The scroll range includes room to center the end options. Paint and hit-test only the rows.
    const emptyAbove = Math.max(0, -offset);
    const emptyBelow = Math.max(0, offset + listViewport.height - rowsHeight);
    const panel = { ...listViewport, y: listViewport.y + emptyAbove, height: listViewport.height - emptyAbove - emptyBelow };
    list.style.clipPath = emptyAbove || emptyBelow ? `inset(${emptyAbove}px 0 ${emptyBelow}px)` : '';
    overlay.layers.push(renderGlass(panel));
    const clip = intersectRects(panel, pane);
    if (!clip) return { scroll, overlay };
    const labels: UiLayer['labels'][number][] = [];
    const rowTop = (index: number) => listViewport.y + index * rowHeight - offset;
    values.forEach((_, index) => {
      const y = rowTop(index);
      if (y < clip.y + clip.height && y + rowHeight > clip.y) labels.push(label(index, y));
    });
    overlay.layers.push({ rectangles: [], icons: [], labels, clip });

    if (expansion > 0) {
      let lensRow = lensPosition?.value ?? highlighted;
      if (settled && !keyboardNavigation) {
        // A wheel or scrollbar gesture can carry the active row out of the pane.
        const firstRowTop = rowTop(0);
        const first = Math.max(0, Math.floor((clip.y - firstRowTop) / rowHeight));
        const last = Math.min(options.length - 1, Math.ceil((clip.y + clip.height - firstRowTop) / rowHeight) - 1);
        if (first <= last) {
          const target = Math.max(first, Math.min(last, highlighted));
          if (target !== highlighted) {
            highlight(target);
            lensPosition?.to(target, 0);
            lensRow = target;
          }
          lensRow = Math.max(first, Math.min(last, lensRow));
        }
      }
      const lens: UiRect = { type: 'rect', id: `${id}-hover-lens`, ...field,
        y: keyboardNavigation ? field.y : rowTop(lensRow), cornerRadius: radius,
        fill: { type: 'liquid-glass', profile: 'lens', color: { r: 1, g: 1, b: 1, a: expansion },
          lens: { depth: 0.7, bend: 0.55, zoom: 1.035, dispersion: 0.1, rim: 0.16 } } };
      if (intersectRects(lens, clip)) overlay.layers.push({ rectangles: [lens], icons: [], labels: [], clip });
    }
    return { scroll, overlay };
  }

  return {
    get overlay() { return current().overlay; },
    get scroll() { return current().scroll; },
    get hasFocus() { return element.contains(document.activeElement); },
    scrollTo(offset: number) { element.scrollTop = offset; },
    setActive(active: boolean) {
      element.hidden = !active;
      if (active) current();
      else setOpen(false, 0);
    },
    destroy() {
      events.abort();
      progress?.destroy();
      alignment?.destroy();
      lensPosition?.destroy();
      scroller.destroy();
    },
  };
}
