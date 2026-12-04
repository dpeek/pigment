import assert from 'node:assert/strict';
import test from 'node:test';
import { layerRowBounds, layoutLayers, pickLayerRow, visibleLayerRange,
  pickLayerInsertion, layerInsertionY, layerDragScrollVelocity } from '../src/editor/layers-layout.ts';
import { editorPanelViewport, EDITOR_PANEL_GAP, layoutEditorPanelHeader, layoutEditorPanels, layoutTopPanelBody, measureEditorPanelHeight, measureTopPanelHeight } from '../src/editor/panel-layout.ts';
import { clampScrollOffset, layoutScrollContainer, scrollOffsetFromThumb, scrollToReveal } from '../src/ui/scroll-container.ts';
import { layoutPropertiesPanel } from '../src/editor/properties-layout.ts';
import { accordionHeaderHeight } from '../src/ui/accordion-layout.ts';
import { inspectorLabelStyle } from '../src/ui/typography.ts';

test('Layers floats at the top of the panel region with rows directly below its fixed heading', () => {
  for (const [width, height] of [[180, 240], [320, 568], [556, 805], [1280, 720], [1920, 1080]]) {
    for (const count of [0, 3, 10, 100]) {
      const { panel, popover, header, scroll } = layoutLayers(width, height, count, 0);
      const viewport = editorPanelViewport(width, height);
      if (width < 560) {
        assert.equal(panel.height, panel.width);
        assert.equal(panel.x + panel.width, viewport.x + viewport.width);
        assert.ok(popover.x + popover.width + 8 <= panel.x);
        const desiredHeight = measureEditorPanelHeight(Math.max(32, scroll.contentHeight));
        assert.equal(popover.height, Math.min(desiredHeight, viewport.height));
        assert.equal(scroll.maximum > 0, scroll.contentHeight > scroll.viewport.height);
        if (desiredHeight <= viewport.height) assert.equal(scroll.track, undefined);
      } else {
        assert.equal(panel.width, viewport.width);
        assert.equal(panel.x, viewport.x);
        assert.equal(popover, undefined);
        assert.ok(scroll.viewport.height <= 224);
      }
      const surface = popover ?? panel;
      const title = layoutEditorPanelHeader(surface);
      assert.equal(panel.y, viewport.y);
      assert.ok(panel.x + panel.width <= width);
      assert.ok(panel.y + panel.height <= viewport.y + viewport.height);
      assert.equal(scroll.viewport.x, title.x);
      assert.equal(scroll.viewport.width, title.width);
      assert.equal(header.x, panel.x + 2);
      assert.equal(header.y, panel.y + 2);
      assert.equal(header.width, panel.width - 4);
      assert.ok(scroll.viewport.y >= title.y + title.height && scroll.viewport.y <= title.y + title.height + 4);
      if (scroll.viewport.height > 0) assert.equal(scroll.viewport.y, title.y + title.height + 4);
      assert.equal(scroll.viewport.y + scroll.viewport.height + 2, surface.y + surface.height);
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
  assert.equal(pickLayerRow(layout, { x: viewport.x + 10, y: viewport.y + viewport.height - 1 }), end - 1);
  assert.ok(layerRowBounds(layout, first).y < viewport.y);
  assert.ok(layerRowBounds(layout, end - 1).y + 32 > viewport.y + viewport.height);
});

test('collapsing Layers leaves its trigger in place and releases the tree viewport for the detail panel', () => {
  const open = layoutLayers(1280, 720, 30, 100);
  const closed = layoutLayers(1280, 720, 30, 100, false);
  assert.deepEqual(closed.header, open.header);
  assert.ok(closed.panel.height < open.panel.height);
  assert.equal(closed.scroll.viewport.height, 0);
  assert.deepEqual(visibleLayerRange(closed), { first: 0, end: 0 });
  const point = { x: open.scroll.viewport.x + 5, y: open.scroll.viewport.y + 5 };
  assert.equal(pickLayerRow(closed, point), undefined);
  const detail = layoutEditorPanels(1280, 720, 30, Infinity, false).detail;
  assert.equal(detail.y, closed.panel.y + closed.panel.height + EDITOR_PANEL_GAP);
});

test('the heading stays fixed while rows use the full body and scroll to the last layer', () => {
  for (const width of [180, 320, 1280]) {
    const height = 720 + 2000 - editorPanelViewport(width, 2000).height;
    const top = layoutLayers(width, height, 100, 0);
    const bottom = layoutLayers(width, height, 100, 1e6);
    assert.deepEqual(top.header, bottom.header);
    if (top.popover) assert.equal(top.popover.height, editorPanelViewport(width, height).height);
    else assert.equal(top.scroll.viewport.height, 224);
    const first = layerRowBounds(top, 0), last = layerRowBounds(bottom, 99);
    const title = layoutEditorPanelHeader(top.popover ?? top.panel);
    const bottomSurface = bottom.popover ?? bottom.panel;
    assert.equal(first.y, title.y + title.height + 4);
    assert.equal(last.y + last.height, bottomSurface.y + bottomSurface.height - 2);
    assert.equal(pickLayerRow(top, { x: first.x + 8, y: first.y + 16 }), 0);
    assert.equal(pickLayerRow(bottom, { x: last.x + 8, y: last.y + 16 }), 99);
    assert.equal(pickLayerRow(top, { x: top.header.x + 8, y: top.header.y + 16 }), undefined);
  }
});

test('a short inspector below navigation leaves one detail control and a complete layer row usable', () => {
  for (const width of [320, 1280]) {
    const height = 200 + 2000 - editorPanelViewport(width, 2000).height;
    const current = layoutLayers(width, height, 100, 0);
    const detail = layoutPropertiesPanel(width, height, 0, 100).clip;
    assert.ok(detail.height >= 32);
    assert.ok(current.scroll.viewport.height >= 32);
    const first = layerRowBounds(current, 0);
    assert.ok(first.y >= current.scroll.viewport.y && first.y + first.height <= current.scroll.viewport.y + current.scroll.viewport.height);
    assert.equal(pickLayerRow(current, { x: first.x + 8, y: first.y + first.height / 2 }), 0);
  }
});

test('small layer lists size the panel to the rows without reserving an action row', () => {
  for (const [count, height] of [[0, 72], [1, 72], [3, 140]]) {
    const current = layoutLayers(1280, 720, count, 0);
    assert.equal(current.panel.height, height);
    assert.equal(current.scroll.viewport.height, height - current.header.height - 8);
  }
});

test('drag insertion targets split row midpoints and exclude the heading, scrollbar and outside points', () => {
  const current = layoutLayers(1280, 720, 20, 0);
  const { viewport } = current.scroll;
  const x = viewport.x + 10;
  for (const [y, expected] of [[0, 0], [15.9, 0], [16, 1], [32, 1], [33, 1], [34, 1], [49.9, 1], [50, 2]]) {
    assert.equal(pickLayerInsertion(current, { x, y: viewport.y + y }), expected);
  }
  for (const point of [
    { x: viewport.x - 1, y: viewport.y + 10 },
    { x: viewport.x + current.rowsWidth, y: viewport.y + 10 },
    { x, y: viewport.y - 1 }, { x, y: viewport.y + viewport.height },
    { x, y: current.header.y + 10 },
  ]) assert.equal(pickLayerInsertion(current, point), undefined);
  const empty = layoutLayers(1280, 720, 0, 0);
  assert.equal(pickLayerInsertion(empty, { x: empty.scroll.viewport.x + 10, y: empty.scroll.viewport.y + 10 }), 0);
  const padded = layoutLayers(1280, 720, 2, 0);
  padded.scroll.viewport = { ...padded.scroll.viewport, height: padded.scroll.viewport.height + 40 };
  padded.rowClip = { ...padded.rowClip, height: padded.rowClip.height + 40 };
  assert.equal(pickLayerInsertion(padded, { x: padded.scroll.viewport.x + 10, y: padded.scroll.viewport.y + 90 }), 2);
});

test('scrolled drag targets retain original gap indices and insertion lines stay inside the viewport', () => {
  const current = layoutLayers(1280, 720, 20, 17);
  const { viewport } = current.scroll;
  const x = viewport.x + 10;
  assert.equal(pickLayerInsertion(current, { x, y: viewport.y }), 1);
  assert.equal(pickLayerInsertion(current, { x, y: viewport.y + 32.9 }), 1);
  assert.equal(pickLayerInsertion(current, { x, y: viewport.y + 33 }), 2);
  assert.equal(layerInsertionY(current, 1), viewport.y + 16);
  assert.equal(layerInsertionY(current, 0), viewport.y + 1);
  assert.equal(layerInsertionY(current, 20), viewport.y + viewport.height - 1);
  const bottom = layoutLayers(1280, 720, 20, 1e6);
  assert.equal(pickLayerInsertion(bottom, { x, y: bottom.scroll.viewport.y + bottom.scroll.viewport.height - 1 }), 20);
  assert.equal(layerInsertionY(bottom, 20), bottom.scroll.viewport.y + bottom.scroll.viewport.height - 1);
  const collapsed = layoutLayers(1280, 0, 20, 0);
  assert.equal(layerInsertionY(collapsed, 0), collapsed.scroll.viewport.y);
});

test('drag edge scrolling accelerates toward the edge and stops outside rows or at a scroll limit', () => {
  const current = layoutLayers(1280, 720, 100, 100);
  const { viewport } = current.scroll;
  const x = viewport.x + 10;
  assert.equal(layerDragScrollVelocity(current, { x, y: viewport.y }), -320);
  assert.equal(layerDragScrollVelocity(current, { x, y: viewport.y + 12 }), -160);
  assert.equal(layerDragScrollVelocity(current, { x, y: viewport.y + 24 }), 0);
  assert.equal(layerDragScrollVelocity(current, { x, y: viewport.y + viewport.height - 12 }), 160);
  assert.equal(layerDragScrollVelocity(current, { x, y: viewport.y + viewport.height / 2 }), 0);
  for (const point of [{ x, y: viewport.y - 1 }, { x, y: viewport.y + viewport.height },
    { x: viewport.x + current.rowsWidth, y: viewport.y + 1 }]) {
    assert.equal(layerDragScrollVelocity(current, point), 0);
  }
  const top = layoutLayers(1280, 720, 100, 0);
  assert.equal(layerDragScrollVelocity(top, { x, y: viewport.y + 1 }), 0);
  const bottom = layoutLayers(1280, 720, 100, 1e6);
  assert.equal(layerDragScrollVelocity(bottom, { x, y: viewport.y + viewport.height - 1 }), 0);
  const short = layoutLayers(1280, 300, 100, 100);
  const shortViewport = short.scroll.viewport;
  assert.equal(shortViewport.height, 32);
  assert.ok(layerDragScrollVelocity(short, { x, y: shortViewport.y + shortViewport.height / 4 }) < 0);
  assert.ok(layerDragScrollVelocity(short, { x, y: shortViewport.y + shortViewport.height * 3 / 4 }) > 0);
  assert.equal(layerDragScrollVelocity(short, { x, y: shortViewport.y + shortViewport.height / 2 }), 0);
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

test('details follow the actual layer list height with a consistent gap across viewport sizes', () => {
  for (const [width, height] of [[180, 240], [320, 568], [556, 805], [1280, 720]]) {
    for (const count of [1, 3, 100]) {
      const layers = layoutLayers(width, height, count, 1e6);
      const properties = layoutEditorPanels(width, height, count, 200).detail;
      assert.equal(layers.panel.x, properties.x);
      assert.equal(layers.panel.width, properties.width);
      const viewport = editorPanelViewport(width, height);
      const gap = Math.min(EDITOR_PANEL_GAP, Math.max(0, viewport.height - 2 * (accordionHeaderHeight(inspectorLabelStyle) + 4)));
      assert.equal(layers.panel.y + layers.panel.height + gap, properties.y);
      assert.ok(properties.y + properties.height <= viewport.y + viewport.height);
      assert.equal(pickLayerRow(layers, { x: properties.x + 10, y: properties.y + 33 }), undefined);
    }
  }
});

test('short floating panel regions keep both headings within the available height', () => {
  for (const width of [0, 24, 48, 60, 100, 1280]) {
    for (const height of [0, 8, 24, 50, 100]) {
      const viewport = editorPanelViewport(width, height);
      const { layers, detail } = layoutEditorPanels(width, height, 100, 376);
      for (const panel of [layers, detail]) {
        assert.ok(Object.values(panel).every(Number.isFinite));
        assert.ok(panel.width >= 0 && panel.height >= 0);
        assert.ok(panel.x >= viewport.x && panel.y >= viewport.y);
        assert.ok(panel.x + panel.width <= viewport.x + viewport.width);
        assert.ok(panel.y + panel.height <= height);
      }
      assert.ok(layers.y + layers.height <= detail.y);
      const availableHeight = viewport.height;
      const visibleHeader = Math.min(accordionHeaderHeight(inspectorLabelStyle), availableHeight / 2, viewport.width);
      assert.ok(layers.height >= visibleHeader && detail.height >= visibleHeader);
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
