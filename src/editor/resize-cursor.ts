import artwork from './resize-cursor.svg?raw';
import type { RectNode } from '../scene';
import { getResizeAngle } from './geometry';
import type { Corner, Edge } from './geometry';

const FALLBACKS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
const CACHE_LIMIT = 128;

/** The browser moves the cursor; only the artwork changes with the resize axis. */
export function createResizeCursor() {
  const cache = new Map<number, string>();
  return (node: RectNode, handle: Corner | Edge): string => {
    const angle = getResizeAngle(node, handle);
    const existing = cache.get(angle);
    if (existing) return existing;
    const svg = artwork.replace('rotate(0 16 16)', `rotate(${angle} 16 16)`);
    const fallback = FALLBACKS[Math.round(angle / 45) % FALLBACKS.length];
    const cursor = `url("data:image/svg+xml,${encodeURIComponent(svg)}") 16 16, ${fallback}`;
    // Free corner resizing can produce a new exact diagonal on each pointer event.
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
    cache.set(angle, cursor);
    return cursor;
  };
}
