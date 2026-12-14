import type { Rect } from "../core/geometry.ts";
import type { ScrollContainer, ScrollRange } from "../ui/scroll-container.ts";
import { createScrollView } from "../ui/scroll-view.ts";

/** Keep native scrolling and hit targets aligned with the painted preview. */
export function createPreviewScroller(
  id: string,
  name: string,
  options: { horizontal?: boolean; scrollbarId?: string } = {},
) {
  const events = new AbortController();
  const element = document.createElement("div");
  element.id = id;
  element.hidden = true;
  element.setAttribute("role", "region");
  element.setAttribute("aria-label", name);
  const extent = document.createElement("div");
  extent.setAttribute("aria-hidden", "true");
  element.append(extent);
  const scrollView = createScrollView(
    element,
    extent,
    options.scrollbarId ?? `${id}-scrollbar`,
    events.signal,
    options,
  );
  for (const type of ["pointerdown", "keydown", "wheel"] as const) {
    element.addEventListener(
      type,
      (event) => {
        if (
          event.type === "keydown" &&
          (event as KeyboardEvent).key === "Escape"
        )
          return;
        event.stopPropagation();
      },
      { passive: true, signal: events.signal },
    );
  }
  let previous: Rect | undefined;
  return {
    element,
    viewport(bounds: Rect): Rect {
      if (
        !previous ||
        previous.x !== bounds.x ||
        previous.y !== bounds.y ||
        previous.width !== bounds.width ||
        previous.height !== bounds.height
      ) {
        previous = bounds;
        Object.assign(element.style, {
          left: `${bounds.x}px`,
          top: `${bounds.y}px`,
          width: `${bounds.width}px`,
          height: `${bounds.height}px`,
        });
      }
      return bounds;
    },
    update(scroll: ScrollContainer, horizontal?: ScrollRange) {
      const { viewport } = scroll;
      element.tabIndex = viewport.width > 0 && viewport.height > 0 ? 0 : -1;
      scrollView.update(scroll, "scroll", horizontal);
    },
    layer: scrollView.layer,
    cancelDrag: scrollView.cancelDrag,
    destroy() {
      events.abort();
      element.remove();
    },
  };
}
