import { intersectRects, type Rect } from "../core/geometry.ts";
import { themeColor } from "../theme.ts";
import type { UiLayer, UiRect } from "../ui.ts";
import { focusRing } from "./focus-ring.ts";
import {
  layoutScrollbars,
  scrollbarGrab,
  scrollOffsetFromThumb,
  type ScrollAxis,
  type Scrollbar,
  type ScrollContainer,
  type ScrollRange,
} from "./scroll-container.ts";

type ScrollMode = "scroll" | "hidden" | "clip";
type Options = { horizontal?: boolean; onScroll?(): void };

export function renderScrollbar(
  id: string,
  bar: Scrollbar | undefined,
  color = themeColor("border"),
): UiRect[] {
  return bar?.thumb
    ? [
        {
          type: "rect",
          id,
          ...bar.thumb,
          cornerRadius: 2,
          fill: { type: "solid", color },
        },
      ]
    : [];
}

/** Native scrolling and focus with Pigment-painted, draggable scrollbars. */
export function createScrollView(
  element: HTMLElement,
  extent: HTMLElement,
  id: string,
  signal: AbortSignal,
  options: Options = {},
) {
  Object.assign(element.style, {
    position: "absolute",
    overscrollBehavior: "contain",
    overflowAnchor: "none",
    scrollbarWidth: "none",
    touchAction: options.horizontal ? "pan-x pan-y" : "pan-y",
    outline: "none",
  });
  const axes: ScrollAxis[] = options.horizontal ? ["y", "x"] : ["y"];
  const hits = new Map<ScrollAxis, HTMLElement>();
  const scrollbarId = (axis: ScrollAxis) =>
    axis === "x" ? `${id}-horizontal` : id;
  let viewport: Rect | undefined;
  let bars: Partial<Record<ScrollAxis, Scrollbar>> = {};
  let drag: { axis: ScrollAxis; pointerId: number; grab: number } | undefined;

  function positionTracks() {
    for (const [axis, hit] of hits) {
      const track = bars[axis]?.track;
      hit.hidden = !track;
      if (!track || !viewport) continue;
      Object.assign(hit.style, {
        left: `${track.x - viewport.x + (element.scrollLeft || 0)}px`,
        top: `${track.y - viewport.y + (element.scrollTop || 0)}px`,
        width: `${track.width}px`,
        height: `${track.height}px`,
      });
    }
  }

  function release() {
    const previous = drag;
    drag = undefined;
    if (!previous) return;
    const hit = hits.get(previous.axis)!;
    if (hit.hasPointerCapture(previous.pointerId))
      hit.releasePointerCapture(previous.pointerId);
  }

  function point(event: PointerEvent, viewport: Rect) {
    const bounds = element.getBoundingClientRect();
    return {
      x:
        viewport.x +
        (event.clientX - bounds.left) *
          (bounds.width > 0 ? viewport.width / bounds.width : 1),
      y:
        viewport.y +
        (event.clientY - bounds.top) *
          (bounds.height > 0 ? viewport.height / bounds.height : 1),
    };
  }

  function dragTo(coordinate: number) {
    if (!drag) return;
    const { axis, grab } = drag;
    const bar = bars[axis];
    if (!bar) return;
    const offset = scrollOffsetFromThumb(bar, coordinate - grab, axis);
    if (axis === "x") element.scrollLeft = offset;
    else element.scrollTop = offset;
    positionTracks();
    options.onScroll?.();
  }

  for (const axis of axes) {
    const hit = document.createElement("div");
    hits.set(axis, hit);
    hit.id = `${scrollbarId(axis)}-hit`;
    hit.setAttribute("aria-hidden", "true");
    hit.style.cssText = `position:absolute;pointer-events:auto;touch-action:none;cursor:${axis === "x" ? "ew" : "ns"}-resize;z-index:1`;
    hit.hidden = true;
    element.append(hit);
    hit.addEventListener(
      "pointerdown",
      (event) => {
        if (!viewport || drag || !event.isPrimary || event.button !== 0) return;
        const at = point(event, viewport);
        const grab = scrollbarGrab(bars[axis], at, axis);
        if (grab === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        drag = { axis, pointerId: event.pointerId, grab };
        hit.setPointerCapture(event.pointerId);
        const thumb = bars[axis]?.thumb;
        if (thumb && grab !== at[axis] - thumb[axis]) dragTo(at[axis]);
      },
      { signal },
    );
    for (const type of [
      "pointermove",
      "pointerup",
      "pointercancel",
      "lostpointercapture",
    ] as const)
      hit.addEventListener(
        type,
        (event) => {
          if (drag?.axis !== axis || event.pointerId !== drag.pointerId) return;
          event.stopPropagation();
          if (
            viewport &&
            (type === "pointerup" ||
              (type === "pointermove" && event.buttons & 1))
          )
            dragTo(point(event, viewport)[axis]);
          if (type !== "pointermove" || !(event.buttons & 1)) release();
        },
        { signal },
      );
    hit.addEventListener(
      "click",
      (event) => {
        event.preventDefault();
        event.stopPropagation();
      },
      { signal },
    );
  }
  element.addEventListener(
    "scroll",
    () => {
      positionTracks();
      options.onScroll?.();
    },
    { signal },
  );
  globalThis.window?.addEventListener("blur", release, { signal });
  signal.addEventListener("abort", release, { once: true });

  return {
    get offset() {
      return element.scrollTop || 0;
    },
    scrollTo(offset: number) {
      if (element.scrollTop !== offset) element.scrollTop = offset;
    },
    cancelDrag: release,
    update(
      scroll: ScrollContainer | undefined,
      mode: ScrollMode = "scroll",
      horizontal?: ScrollRange,
    ) {
      element.style.overflowX =
        mode === "clip"
          ? "clip"
          : mode === "scroll" && options.horizontal
            ? "auto"
            : "hidden";
      element.style.overflowY = mode === "scroll" ? "auto" : mode;
      extent.style.height = `${scroll?.contentHeight ?? 0}px`;
      if (options.horizontal && scroll) {
        extent.style.width = `${scroll.viewport.width + (horizontal?.maximum ?? 0)}px`;
        if (element.scrollLeft !== (horizontal?.offset ?? 0))
          element.scrollLeft = horizontal?.offset ?? 0;
      }
      if (scroll && element.scrollTop !== scroll.offset)
        element.scrollTop = scroll.offset;
      viewport = mode === "scroll" ? scroll?.viewport : undefined;
      bars = scroll && viewport ? layoutScrollbars(scroll, horizontal) : {};
      if (drag && !bars[drag.axis]?.track) release();
      positionTracks();
    },
    layer(clip = viewport): UiLayer | undefined {
      if (!viewport || !clip) return;
      const rectangles: UiRect[] = [];
      if (element.matches(":focus-visible") && intersectRects(viewport, clip)) {
        rectangles.push({
          type: "rect",
          id: `${id}-focus`,
          ...viewport,
          cornerRadius: 4,
          stroke: focusRing(),
        });
      }
      for (const axis of axes) {
        const bar = bars[axis];
        if (bar?.thumb && intersectRects(bar.thumb, clip)) {
          rectangles.push(
            ...renderScrollbar(
              scrollbarId(axis),
              bar,
              themeColor(drag?.axis === axis ? "text-muted" : "border"),
            ),
          );
        }
      }
      if (rectangles.length) return { rectangles, icons: [], labels: [], clip };
    },
  };
}
