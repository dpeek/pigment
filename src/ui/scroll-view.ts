import { intersectRects, type Rect } from '../core/geometry.ts';
import { themeColor } from '../theme.ts';
import type { UiLayer, UiRect } from '../ui.ts';
import { focusRing } from './focus-ring.ts';
import { scrollOffsetFromThumb, type ScrollContainer } from './scroll-container.ts';

type ScrollMode = 'scroll' | 'hidden' | 'clip';

/** Use a native vertical scroll host with a Pigment-painted scrollbar. */
export function createScrollView(element: HTMLElement, extent: HTMLElement, id: string, signal: AbortSignal, onScroll?: () => void) {
  Object.assign(element.style, { position: 'absolute', overscrollBehavior: 'contain', overflowAnchor: 'none',
    scrollbarWidth: 'none', touchAction: 'pan-y', outline: 'none' });
  const hit = document.createElement('div');
  hit.id = `${id}-hit`;
  hit.setAttribute('aria-hidden', 'true');
  hit.style.cssText = 'position:absolute;pointer-events:auto;touch-action:none;cursor:ns-resize;z-index:1';
  hit.hidden = true;
  element.append(hit);
  let layout: ScrollContainer | undefined;
  let drag: { pointerId: number; grab: number } | undefined;

  function positionTrack() {
    const track = layout?.track;
    hit.hidden = !track;
    if (!track || !layout) return;
    Object.assign(hit.style, { left: `${track.x - layout.viewport.x}px`,
      top: `${track.y - layout.viewport.y + element.scrollTop}px`, width: `${track.width}px`, height: `${track.height}px` });
  }

  function release() {
    const id = drag?.pointerId;
    drag = undefined;
    if (id !== undefined && hit.hasPointerCapture(id)) hit.releasePointerCapture(id);
  }

  function yInViewport(event: PointerEvent, viewport: Rect) {
    const bounds = element.getBoundingClientRect();
    return viewport.y + (event.clientY - bounds.top) * (bounds.height > 0 ? viewport.height / bounds.height : 1);
  }

  function dragTo(y: number) {
    if (!layout || !drag) return;
    element.scrollTop = scrollOffsetFromThumb(layout, y - drag.grab);
    positionTrack();
    onScroll?.();
  }

  hit.addEventListener('pointerdown', (event) => {
    if (!layout?.thumb || !event.isPrimary || event.button !== 0) return;
    const y = yInViewport(event, layout.viewport);
    const { thumb } = layout;
    const onThumb = y >= thumb.y && y < thumb.y + thumb.height;
    event.preventDefault();
    event.stopPropagation();
    drag = { pointerId: event.pointerId, grab: onThumb ? y - thumb.y : thumb.height / 2 };
    hit.setPointerCapture(event.pointerId);
    if (!onThumb) dragTo(y);
  }, { signal });
  for (const type of ['pointermove', 'pointerup', 'pointercancel', 'lostpointercapture'] as const) hit.addEventListener(type, (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    event.stopPropagation();
    if (layout && (type === 'pointerup' || type === 'pointermove' && (event.buttons & 1))) dragTo(yInViewport(event, layout.viewport));
    if (type !== 'pointermove' || !(event.buttons & 1)) release();
  }, { signal });
  hit.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); }, { signal });
  element.addEventListener('scroll', () => { positionTrack(); onScroll?.(); }, { signal });
  signal.addEventListener('abort', release, { once: true });

  return {
    get offset() { return element.scrollTop; },
    scrollTo(offset: number) { if (element.scrollTop !== offset) element.scrollTop = offset; },
    update(scroll: ScrollContainer | undefined, mode: ScrollMode = 'scroll') {
      element.style.overflowX = mode === 'clip' ? 'clip' : 'hidden';
      element.style.overflowY = mode === 'scroll' ? 'auto' : mode;
      extent.style.height = `${scroll?.contentHeight ?? 0}px`;
      if (scroll && element.scrollTop !== scroll.offset) element.scrollTop = scroll.offset;
      layout = mode === 'scroll' ? scroll : undefined;
      if (!layout?.track) release();
      positionTrack();
    },
    layer(clip = layout?.viewport): UiLayer | undefined {
      if (!layout || !clip) return;
      const { thumb, viewport } = layout;
      const rectangles: UiRect[] = [];
      if (element.matches(':focus-visible') && intersectRects(viewport, clip)) {
        rectangles.push({ type: 'rect', id: `${id}-focus`, ...viewport, cornerRadius: 4, stroke: focusRing() });
      }
      if (thumb && intersectRects(thumb, clip)) rectangles.push({ type: 'rect', id, ...thumb, cornerRadius: 2,
        fill: { type: 'solid', color: themeColor(drag ? 'text-muted' : 'border') } });
      if (rectangles.length) return { rectangles, icons: [], labels: [], clip };
    },
  };
}
