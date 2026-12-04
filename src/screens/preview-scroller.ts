import type { Rect } from '../core/geometry.ts';
import type { ScrollContainer } from '../ui/scroll-container.ts';

/** Keep native scrolling and hit targets aligned with the painted preview. */
export function createPreviewScroller(id: string, name: string) {
  const events = new AbortController();
  const element = document.createElement('div');
  element.id = id;
  element.className = 'component-preview-scroll';
  element.hidden = true;
  element.setAttribute('role', 'region');
  element.setAttribute('aria-label', name);
  const extent = document.createElement('div');
  element.append(extent);
  for (const type of ['pointerdown', 'keydown', 'wheel'] as const) {
    element.addEventListener(type, (event) => {
      if (event.type === 'keydown' && (event as KeyboardEvent).key === 'Escape') return;
      event.stopPropagation();
    }, { passive: true, signal: events.signal });
  }
  let previous: Rect | undefined;
  return {
    element,
    viewport(bounds: Rect): Rect {
      if (!previous || previous.x !== bounds.x || previous.y !== bounds.y || previous.width !== bounds.width || previous.height !== bounds.height) {
        previous = bounds;
        Object.assign(element.style, { left: `${bounds.x}px`, top: `${bounds.y}px`, width: `${bounds.width}px`, height: `${bounds.height}px` });
      }
      // Classic scrollbars use part of the pane on some platforms.
      return { ...bounds, width: Math.min(bounds.width, element.clientWidth), height: Math.min(bounds.height, element.clientHeight) };
    },
    update(scroll: ScrollContainer, horizontalOverflow = 0) {
      const { viewport } = scroll;
      element.tabIndex = viewport.width > 0 && viewport.height > 0 ? 0 : -1;
      extent.style.width = `${viewport.width + horizontalOverflow}px`;
      extent.style.height = `${scroll.contentHeight}px`;
    },
    destroy() { events.abort(); element.remove(); },
  };
}
