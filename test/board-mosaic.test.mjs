import { test, expect } from "bun:test";
import { layoutMosaic } from "../src/board/mosaic.ts";
import { galleryLayout } from "../src/board/preview.ts";

test("gallery previews fit the artwork edge to edge in either orientation", () => {
  for (const [width, height, w, h] of [
    [378, 672, 675, 1200],
    [364, 246, 1200, 811],
    [800, 800, 1200, 1200],
    [10000, 1, 1200, 1],
  ]) {
    const layout = galleryLayout({ x: -143, y: 123, width, height });
    expect(layout.width).toBe(w);
    expect(layout.height).toBe(h);
    const { x, y, zoom } = layout.camera;
    expect((-143 + width / 2) * zoom + x).toBeCloseTo(w / 2);
    expect((123 + height / 2) * zoom + y).toBeCloseTo(h / 2);
  }
});

test("justified gallery rows preserve order and aspect ratios across resizes and pagination", () => {
  const sizes = [
    1.6, 1.48, 1.48, 1.48, 1.48, 0.5625, 1.5, 0.83, 1, 0.5, 1.8, 1, 1.5, 0.9,
    1.3,
  ].map((width) => ({ width, height: 1 }));
  for (const width of [288, 358, 520, 783, 915, 1371, 1600]) {
    for (const length of [1, 6, 8, 12, 15]) {
      const { gap, tiles } = layoutMosaic(sizes.slice(0, length), width);
      expect(tiles).toHaveLength(length);
      let used = 0;
      for (const [index, tile] of tiles.entries()) {
        if (used === width) used = 0;
        if (used) expect(tile.height).toBe(tiles[index - 1].height);
        used += tile.width + (used ? gap : 0);
        expect(used).toBeLessThanOrEqual(width);
        expect(
          Math.abs(tile.width - tile.height * sizes[index].width),
        ).toBeLessThan(2);
      }
    }
  }
});

test("an empty gallery or lone portrait does not produce an oversized row", () => {
  expect(layoutMosaic([], 800).tiles).toEqual([]);
  const { tiles } = layoutMosaic([{ width: 1, height: 2 }], 1200);
  expect(tiles[0].height).toBeLessThan(600);
  expect(tiles[0].width).toBe(tiles[0].height / 2);
});
