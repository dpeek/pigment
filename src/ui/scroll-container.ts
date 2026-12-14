import type { Point, Rect } from "../core/geometry.ts";

export const scrollTrackWidth = 8;

export type ScrollAxis = "x" | "y";
export type ScrollRange = {
  offset: number;
  maximum: number;
};
export type Scrollbar = ScrollRange & {
  track?: Rect;
  thumb?: Rect;
};
export type ScrollContainer = Scrollbar & {
  viewport: Rect;
  contentHeight: number;
};

export function clampScrollOffset(
  offset: number,
  contentHeight: number,
  viewportHeight: number,
): number {
  return Math.max(
    0,
    Math.min(offset, Math.max(0, contentHeight - viewportHeight)),
  );
}

/** Reveal a content-space interval without disturbing an already visible item. */
export function scrollToReveal(
  offset: number,
  top: number,
  height: number,
  viewportHeight: number,
): number {
  if (height >= viewportHeight || top < offset) return top;
  if (top + height > offset + viewportHeight)
    return top + height - viewportHeight;
  return offset;
}

/** Scrolling is UI state; these bounds remain independent of document geometry. */
export function layoutScrollContainer(
  viewport: Rect,
  contentHeight: number,
  offset: number,
): ScrollContainer {
  const maximum = Math.max(0, contentHeight - viewport.height);
  const clamped = clampScrollOffset(offset, contentHeight, viewport.height);
  return {
    viewport,
    contentHeight,
    ...layoutScrollbar(viewport, { maximum, offset: clamped }, "y"),
  };
}

function layoutScrollbar(
  viewport: Rect,
  range: ScrollRange,
  axis: ScrollAxis,
  corner = 0,
): Scrollbar {
  const horizontal = axis === "x";
  const visible = horizontal ? viewport.width : viewport.height;
  const cross = horizontal ? viewport.height : viewport.width;
  const size = visible - corner;
  if (range.maximum <= 0 || size <= 0 || cross < 12) return range;
  const length = Math.min(
    size,
    Math.max(24, (size * visible) / (range.maximum + visible)),
  );
  const travel = (range.offset / range.maximum) * (size - length);
  const x = viewport.x + viewport.width - scrollTrackWidth,
    y = viewport.y + viewport.height - scrollTrackWidth;
  const track = horizontal
    ? { x: viewport.x, y, width: size, height: scrollTrackWidth }
    : { x, y: viewport.y, width: scrollTrackWidth, height: size };
  const thumb = horizontal
    ? { x: track.x + travel, y: y + 2, width: length, height: 4 }
    : { x: x + 2, y: track.y + travel, width: 4, height: length };
  return { ...range, track, thumb };
}

export function layoutScrollbars(
  scroll: ScrollContainer,
  horizontal?: ScrollRange,
): { x?: Scrollbar; y: Scrollbar } {
  if (!horizontal) return { y: scroll };
  const x = layoutScrollbar(
    scroll.viewport,
    horizontal,
    "x",
    scroll.track ? scrollTrackWidth : 0,
  );
  const y =
    x.track && scroll.track
      ? layoutScrollbar(
          scroll.viewport,
          { maximum: scroll.maximum, offset: scroll.offset },
          "y",
          scrollTrackWidth,
        )
      : scroll;
  return { x, y };
}

/** Return the pointer's distance from the thumb start, centering clicks on the track. */
export function scrollbarGrab(
  scroll: Scrollbar | undefined,
  at: Point,
  axis: ScrollAxis = "y",
): number | undefined {
  const track = scroll?.track,
    thumb = scroll?.thumb;
  if (
    !track ||
    !thumb ||
    at.x < track.x ||
    at.x >= track.x + track.width ||
    at.y < track.y ||
    at.y >= track.y + track.height
  )
    return;
  const length = axis === "x" ? thumb.width : thumb.height;
  const distance = at[axis] - thumb[axis];
  return distance >= 0 && distance < length ? distance : length / 2;
}

/** Convert a dragged thumb position back into a content scroll offset. */
export function scrollOffsetFromThumb(
  scroll: Scrollbar,
  thumbStart: number,
  axis: ScrollAxis = "y",
): number {
  if (!scroll.track || !scroll.thumb) return scroll.offset;
  const length = axis === "x" ? "width" : "height";
  const travel = scroll.track[length] - scroll.thumb[length];
  if (travel <= 0) return 0;
  return Math.max(
    0,
    Math.min(
      scroll.maximum,
      ((thumbStart - scroll.track[axis]) / travel) * scroll.maximum,
    ),
  );
}
