import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutSelectPopup, selectOptionAt, SELECT_ROW_HEIGHT } from '../src/ui/select-layout.ts';

const viewport = { x: 0, y: 0, width: 1000, height: 800 };
const anchor = { x: 764, y: 100, width: 220, height: 32 };

test('menus open below their field, align right and show at most eight complete rows', () => {
  const layout = layoutSelectPopup(anchor, viewport, 30);
  assert.deepEqual(layout.panel, { x: 764, y: 136, width: 220, height: 264 });
  assert.equal(layout.scroll.viewport.height, 8 * SELECT_ROW_HEIGHT);
  assert.deepEqual(layout.rows.map(({ index }) => index), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.ok(layout.scroll.thumb);
  const short = layoutSelectPopup({ ...anchor, width: 100 }, viewport, 2);
  assert.equal(short.panel.x + short.panel.width, anchor.x + 100);
  assert.equal(short.panel.width, 220);
  assert.equal(short.panel.height, 72);
  assert.equal(short.scroll.track, undefined);
});

test('menus flip above near the bottom and respect nonzero viewport origins', () => {
  const field = { ...anchor, y: 730 };
  const layout = layoutSelectPopup(field, viewport, 30);
  assert.equal(layout.panel.y + layout.panel.height, field.y - 4);
  assert.equal(layout.panel.height, 264);
  const inset = { x: 100, y: 50, width: 260, height: 300 };
  const clipped = layoutSelectPopup({ x: 340, y: 210, width: 100, height: 32 }, inset, 30);
  assert.ok(clipped.panel.x >= inset.x + 8);
  assert.equal(clipped.panel.x + clipped.panel.width, inset.x + inset.width - 8);
  assert.ok(clipped.panel.y >= inset.y + 8);
  assert.ok(clipped.panel.y + clipped.panel.height <= inset.y + inset.height - 8);
  assert.ok(clipped.panel.y + clipped.panel.height <= 206);
});

test('scrolling emits intersecting rows and clamps to the first and last options', () => {
  const partial = layoutSelectPopup(anchor, viewport, 30, 40);
  assert.equal(partial.scroll.offset, 40);
  assert.deepEqual(partial.rows.map(({ index }) => index), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(partial.rows[0].bounds.y, partial.scroll.viewport.y - 8);
  const last = layoutSelectPopup(anchor, viewport, 30, 100000);
  assert.equal(last.scroll.offset, last.scroll.maximum);
  assert.deepEqual(last.rows.map(({ index }) => index), [22, 23, 24, 25, 26, 27, 28, 29]);
  const first = layoutSelectPopup(anchor, viewport, 30, -100);
  assert.equal(first.scroll.offset, 0);
  assert.equal(first.rows[0].index, 0);
});

test('hit testing excludes padding, scrollbar tracks and clipped row portions', () => {
  const layout = layoutSelectPopup(anchor, viewport, 30, 40);
  const { panel, scroll } = layout;
  assert.equal(selectOptionAt(layout, { x: panel.x + 1, y: panel.y + 20 }), undefined);
  assert.equal(selectOptionAt(layout, { x: scroll.viewport.x + 1, y: scroll.viewport.y - 1 }), undefined);
  assert.equal(selectOptionAt(layout, { x: scroll.viewport.x + 1, y: scroll.viewport.y }), 1);
  assert.equal(selectOptionAt(layout, { x: scroll.track.x, y: scroll.track.y + 20 }), undefined);
  assert.equal(selectOptionAt(layout, { x: scroll.viewport.x + 1, y: scroll.viewport.y + scroll.viewport.height }), undefined);
  for (const { index, bounds } of layout.rows.slice(1, -1)) {
    assert.equal(selectOptionAt(layout, { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }), index);
  }
});

test('empty menus and tiny viewports retain finite, nonnegative geometry', () => {
  for (const [width, height] of [[0, 0], [1, 1], [8, 12], [17, 20], [80, 50], [320, 240]]) {
    for (const count of [0, 1, 30]) {
      const area = { x: 40, y: 60, width, height };
      const layout = layoutSelectPopup({ x: 40, y: 60, width: 220, height: 32 }, area, count, 10000);
      for (const rect of [layout.panel, layout.scroll.viewport, ...layout.rows.map(({ bounds }) => bounds)]) {
        assert.ok(Object.values(rect).every(Number.isFinite));
        assert.ok(rect.width >= 0 && rect.height >= 0);
      }
      assert.ok(layout.panel.x >= area.x && layout.panel.x + layout.panel.width <= area.x + width);
      assert.ok(layout.panel.y >= area.y && layout.panel.y + layout.panel.height <= area.y + height);
      if (count === 0 || layout.scroll.viewport.height === 0 || layout.scroll.viewport.width === 0) {
        assert.deepEqual(layout.rows, []);
      }
    }
  }
});
