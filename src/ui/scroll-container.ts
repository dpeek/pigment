import type { Rect } from '../core/geometry.ts';

export const scrollTrackWidth = 8;

export type ScrollContainer = {
  viewport: Rect;
  contentHeight: number;
  offset: number;
  maximum: number;
  track?: Rect;
  thumb?: Rect;
};

export function clampScrollOffset(offset: number, contentHeight: number, viewportHeight: number): number {
  return Math.max(0, Math.min(offset, Math.max(0, contentHeight - viewportHeight)));
}

/** Reveal a content-space interval without disturbing an already visible item. */
export function scrollToReveal(offset: number, top: number, height: number, viewportHeight: number): number {
  if (height >= viewportHeight || top < offset) return top;
  if (top + height > offset + viewportHeight) return top + height - viewportHeight;
  return offset;
}

/** Scrolling is UI state; these bounds remain independent of document geometry. */
export function layoutScrollContainer(viewport: Rect, contentHeight: number, offset: number): ScrollContainer {
  const maximum = Math.max(0, contentHeight - viewport.height);
  const clamped = clampScrollOffset(offset, contentHeight, viewport.height);
  if (maximum === 0 || viewport.height <= 0 || viewport.width < 12) {
    return { viewport, contentHeight, maximum, offset: clamped };
  }
  const track = { x: viewport.x + viewport.width - scrollTrackWidth, y: viewport.y, width: scrollTrackWidth, height: viewport.height };
  const thumbHeight = Math.min(track.height, Math.max(24, track.height * viewport.height / contentHeight));
  const thumb = {
    x: track.x + 2, y: track.y + clamped / maximum * (track.height - thumbHeight),
    width: 4, height: thumbHeight,
  };
  return { viewport, contentHeight, maximum, offset: clamped, track, thumb };
}

/** Convert a dragged thumb position back into a content scroll offset. */
export function scrollOffsetFromThumb(scroll: ScrollContainer, thumbTop: number): number {
  if (!scroll.track || !scroll.thumb) return scroll.offset;
  const travel = scroll.track.height - scroll.thumb.height;
  if (travel <= 0) return 0;
  return clampScrollOffset((thumbTop - scroll.track.y) / travel * scroll.maximum, scroll.contentHeight, scroll.viewport.height);
}
