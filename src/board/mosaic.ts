import type { PreviewSize } from "./community.ts";

/** Choose breaks in publication order, balancing row heights across the whole page. */
export function layoutMosaic(sizes: readonly PreviewSize[], width: number) {
  const gap = Math.max(10, Math.min(18, Math.round(width * 0.011)));
  const target = Math.max(200, width / 4.5);
  const count = sizes.length;
  if (width <= 0) return { gap, tiles: [] };
  // Extreme strips need enough space for a caption. Contain the image inside that tile.
  const ratios = sizes.map(({ width, height }) =>
    Math.max(0.4, Math.min(3.5, width / height)),
  );
  const costs = Array.from({ length: count + 1 }, () => Infinity);
  const breaks: number[] = [];
  costs[count] = 0;
  for (let start = count - 1; start >= 0; start--) {
    let sum = 0;
    let narrowest = Infinity;
    for (let end = start; end < count; end++) {
      sum += ratios[end];
      const height = (width - gap * (end - start)) / sum;
      narrowest = Math.min(narrowest, ratios[end]);
      if (end > start && narrowest * height < Math.min(120, width * 0.27))
        break;
      // Doubling and halving the target height should carry the same penalty.
      const cost = Math.log(height / target) ** 2 + costs[end + 1];
      if (cost < costs[start]) {
        costs[start] = cost;
        breaks[start] = end + 1;
      }
      if (height <= target * 0.6) break;
    }
  }

  const tiles: PreviewSize[] = [];
  for (let start = 0; start < count; start = breaks[start]) {
    const end = breaks[start];
    const space = width - gap * (end - start - 1);
    const sum = ratios.slice(start, end).reduce((a, b) => a + b, 0);
    // A short last row can stop early instead of enlarging a lone portrait.
    const height = Math.min(
      space / sum,
      end === count ? target * 1.65 : Infinity,
    );
    let edge = 0;
    for (let i = start; i < end; i++) {
      const left = Math.round(edge);
      edge += ratios[i] * height;
      tiles.push({
        width: Math.round(edge) - left,
        height: Math.round(height),
      });
    }
  }
  return { gap, tiles };
}
