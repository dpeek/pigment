import assert from 'node:assert/strict';
import test from 'node:test';
import { layerRowBounds, layoutLayers, pickLayerRow, visibleLayerRange } from '../src/editor/layers-layout.ts';
import { layoutTopPanel, layoutTopPanelBody, measureTopPanelHeight } from '../src/editor/panel-layout.ts';
import { clampScrollOffset, layoutScrollContainer, scrollOffsetFromThumb, scrollToReveal } from '../src/ui/scroll-container.ts';
import { APP_DOCK_WIDTH } from '../src/app-layout.ts';

test('layers panel stays top left with its heading outside the scroll viewport across sizes', () => {
  for (const [width, height] of [[180, 240], [320, 568], [556, 805], [1280, 720], [1920, 1080]]) {
    for (const count of [0, 3, 100]) {
      const { panel, scroll } = layoutLayers(width, height, count, 0);
      const margin = width - APP_DOCK_WIDTH <= 420 ? 8 : 16;
      assert.ok(panel.width <= 220);
      assert.equal(panel.x, APP_DOCK_WIDTH + margin);
      assert.equal(panel.y, margin);
      assert.ok(panel.x + panel.width <= width);
      assert.ok(panel.y + panel.height <= height - margin);
      assert.ok(scroll.viewport.y >= panel.y + 32);
      assert.ok(scroll.viewport.height <= 224 && scroll.viewport.height <= height * 0.3);
      assert.equal(scroll.viewport.y + scroll.viewport.height + 8, panel.y + panel.height);
    }
  }
});

test('scrolled hit testing follows visible rows and excludes clipped areas, gaps and scrollbar', () => {
  const layout = layoutLayers(1280, 720, 20, 17);
  const viewport = layout.scroll.viewport;
  assert.equal(pickLayerRow(layout, { x: viewport.x + 10, y: viewport.y + 1 }), 0);
  assert.equal(pickLayerRow(layout, { x: viewport.x + 10, y: viewport.y + 14 }), 0);
  assert.equal(pickLayerRow(layout, { x: viewport.x + 10, y: viewport.y + 15 }), undefined);
  assert.equal(pickLayerRow(layout, { x: viewport.x + 10, y: viewport.y + 17 }), 1);
  assert.equal(pickLayerRow(layout, { x: viewport.x + 10, y: viewport.y - 1 }), undefined);
  assert.equal(pickLayerRow(layout, { x: viewport.x + 10, y: viewport.y + viewport.height }), undefined);
  assert.equal(pickLayerRow(layout, { x: viewport.x + viewport.width - 4, y: viewport.y + 10 }), undefined);
  const { first, end } = visibleLayerRange(layout);
  assert.equal(first, 0);
  assert.equal(end, 7);
  assert.ok(layerRowBounds(layout, first).y < viewport.y);
  assert.ok(layerRowBounds(layout, end - 1).y + 32 > viewport.y + viewport.height);
});

test('scroll clamping and reveal preserve visibility through content changes', () => {
  const many = layoutLayers(1280, 720, 20, 1e6);
  assert.equal(many.scroll.offset, many.scroll.maximum);
  const fewer = layoutLayers(1280, 720, 3, many.scroll.offset);
  assert.equal(fewer.scroll.offset, 0);
  assert.equal(fewer.scroll.thumb, undefined);
  assert.equal(clampScrollOffset(-100, 500, 200), 0);
  assert.equal(scrollToReveal(100, 120, 32, 200), 100);
  assert.equal(scrollToReveal(100, 80, 32, 200), 80);
  assert.equal(scrollToReveal(100, 290, 32, 200), 122);
  const empty = layoutLayers(1280, 720, 0, 100);
  assert.equal(pickLayerRow(empty, { x: empty.scroll.viewport.x + 8, y: empty.scroll.viewport.y + 8 }), undefined);
  assert.deepEqual(visibleLayerRange(empty), { first: 0, end: 0 });
});

test('scrollbar thumb movement maps to the complete content range', () => {
  const viewport = { x: 10, y: 20, width: 200, height: 200 };
  const scroll = layoutScrollContainer(viewport, 1000, 400);
  assert.equal(scroll.thumb.height, 40);
  assert.equal(scroll.thumb.y, 100);
  assert.equal(scrollOffsetFromThumb(scroll, viewport.y), 0);
  assert.equal(scrollOffsetFromThumb(scroll, viewport.y + viewport.height - scroll.thumb.height), 800);
  assert.equal(scrollOffsetFromThumb(scroll, -100), 0);
  assert.equal(scrollOffsetFromThumb(scroll, 1e6), 800);
  assert.equal(scrollOffsetFromThumb(scroll, scroll.thumb.y), scroll.offset);
});

test('layers leave the right properties panel clear across viewport sizes', () => {
  for (const [width, height] of [[180, 240], [320, 568], [556, 805], [1280, 720]]) {
    for (const count of [1, 3, 100]) {
      const layers = layoutLayers(width, height, count, 1e6);
      const properties = layoutTopPanel(width, height, 'right', 200);
      assert.ok(layers.panel.x + layers.panel.width < properties.x);
      assert.equal(layers.panel.y, properties.y);
      assert.equal(pickLayerRow(layers, { x: properties.x + 10, y: properties.y + 33 }), undefined);
    }
  }
});

test('shared panel content keeps its heading fixed and its body bounded when space runs out', () => {
  assert.equal(measureTopPanelHeight(100), 140);
  for (const width of [0, 8, 180, 220]) {
    for (const height of [0, 20, 32, 40, 140]) {
      const panel = { x: 16, y: 16, width, height };
      const body = layoutTopPanelBody(panel);
      assert.ok(body.width >= 0 && body.height >= 0);
      assert.ok(body.x >= panel.x && body.y >= panel.y);
      assert.ok(body.x + body.width <= panel.x + panel.width);
      assert.ok(body.y + body.height <= panel.y + panel.height);
      if (height >= 40) {
        assert.equal(body.y, panel.y + 32);
        assert.equal(body.y + body.height, panel.y + panel.height - 8);
      }
    }
  }
});

test('large layer lists still address only the visible range and reach the final row', () => {
  const count = 1_000_000;
  const current = layoutLayers(1280, 720, count, Number.MAX_SAFE_INTEGER);
  const { first, end } = visibleLayerRange(current);
  assert.equal(end, count);
  assert.ok(end - first <= 8);
  const last = layerRowBounds(current, count - 1);
  assert.equal(last.y + last.height, current.scroll.viewport.y + current.scroll.viewport.height);
  assert.equal(pickLayerRow(current, { x: last.x + 8, y: last.y + 16 }), count - 1);
});
