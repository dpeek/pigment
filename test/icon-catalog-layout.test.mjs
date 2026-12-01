import assert from 'node:assert/strict';
import test from 'node:test';
import { layoutIconCatalog } from '../src/screens/icon-catalog-layout.ts';
import { APP_DOCK_WIDTH } from '../src/app-layout.ts';

test('catalog reflows all icons into ordered non-overlapping rows within the available width', () => {
  for (const width of [180, 320, 480, 768, 1280, 1920]) {
    const current = layoutIconCatalog(width, 720, 18);
    assert.equal(current.cells.length, 18);
    assert.ok(current.columns >= 1 && current.columns <= 6);
    assert.deepEqual(current.scroll.viewport, { x: APP_DOCK_WIDTH, y: 0, width: width - APP_DOCK_WIDTH, height: 720 });
    assert.equal(current.cells[0].bounds.y, width - APP_DOCK_WIDTH < 480 ? 16 : 28);
    assert.deepEqual(current.cells.map((cell) => cell.index), Array.from({ length: 18 }, (_, index) => index));
    for (const cell of current.cells) {
      assert.ok(cell.bounds.x >= APP_DOCK_WIDTH);
      assert.ok(cell.bounds.x + cell.bounds.width <= width);
      assert.ok(cell.bounds.y >= current.scroll.viewport.y);
      assert.equal(cell.icon.width, 32);
      assert.equal(cell.icon.x + cell.icon.width / 2, cell.bounds.x + cell.bounds.width / 2);
      assert.ok(cell.label.y > cell.icon.y + cell.icon.height);
    }
    for (let index = 1; index < current.cells.length; index++) {
      const previous = current.cells[index - 1].bounds;
      const next = current.cells[index].bounds;
      if (index % current.columns === 0) assert.ok(next.y >= previous.y + previous.height);
      else {
        assert.equal(next.y, previous.y);
        assert.ok(next.x >= previous.x + previous.width);
      }
    }
  }
});

test('short catalog screens can scroll to the last icon while keeping the dock clear', () => {
  const start = layoutIconCatalog(320, 240, 18);
  const end = layoutIconCatalog(320, 240, 18, 1e6);
  assert.ok(start.scroll.maximum > 0);
  assert.equal(start.scroll.offset, 0);
  assert.equal(end.scroll.offset, end.scroll.maximum);
  assert.deepEqual(end.scroll.viewport, start.scroll.viewport);
  const last = end.cells.at(-1).bounds;
  assert.ok(last.y >= end.scroll.viewport.y);
  assert.equal(last.y + last.height, 240 - 16);
  assert.ok(end.scroll.thumb.y >= 0);
  assert.ok(end.cells.every((cell) => cell.bounds.x >= APP_DOCK_WIDTH));
  assert.equal(end.scroll.thumb.y + end.scroll.thumb.height, 240);
  assert.equal(start.cells[0].bounds.y - end.cells[0].bounds.y, end.scroll.maximum);
});

test('scroll is clamped after resizing and empty or unusable viewports stay finite', () => {
  const narrow = layoutIconCatalog(180, 240, 18, 1e6);
  const expanded = layoutIconCatalog(1920, 1080, 18, narrow.scroll.offset);
  assert.equal(expanded.scroll.offset, 0);
  assert.equal(expanded.scroll.thumb, undefined);
  for (const [width, height, count] of [[0, 0, 0], [12, 20, 0], [NaN, Infinity, NaN], [200, 200, -10]]) {
    const current = layoutIconCatalog(width, height, count, NaN);
    assert.deepEqual(current.cells, []);
    assert.ok(Number.isFinite(current.scroll.maximum) && current.scroll.maximum >= 0);
    for (const value of Object.values(current.scroll.viewport)) assert.ok(Number.isFinite(value) && value >= 0);
  }
});

