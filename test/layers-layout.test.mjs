import assert from "node:assert/strict";
import test from "node:test";
import {
  layerRowBounds,
  layoutLayers,
  pickLayerRow,
  visibleLayerRange,
  pickLayerInsertion,
  layerInsertionY,
  layerDragScrollVelocity,
} from "../src/editor/layers-layout.ts";
import {
  layoutEditorPanelHeader,
  layoutEditorSidebar,
  layoutTopPanelBody,
  measureEditorPanelHeight,
  measureTopPanelHeight,
} from "../src/editor/panel-layout.ts";
import { layoutToolbar } from "../src/editor/toolbar-layout.ts";
import {
  clampScrollOffset,
  layoutScrollContainer,
  scrollOffsetFromThumb,
  scrollToReveal,
} from "../src/ui/scroll-container.ts";
import { layoutPropertiesPanel } from "../src/editor/properties-layout.ts";

test("Layers floats at the top of the panel region with rows directly below its fixed heading", () => {
  for (const [width, height] of [
    [180, 240],
    [320, 568],
    [556, 805],
    [1280, 720],
    [1920, 1080],
  ]) {
    for (const count of [0, 3, 10, 100]) {
      const { panel, popover, header, scroll } = layoutLayers(
        width,
        height,
        count,
        0,
      );
      const chrome = layoutToolbar(width, height);
      const viewport = chrome.layersViewport;
      const available = chrome.popoverViewport ?? viewport;
      const desiredHeight = measureEditorPanelHeight(
        Math.max(32, scroll.contentHeight),
      );
      if (width < 560) {
        assert.equal(panel.height, panel.width);
        assert.ok(popover.x >= panel.x + panel.width + 8);
        assert.ok(popover.x + popover.width <= available.x + available.width);
      } else {
        assert.equal(panel.width, viewport.width);
        assert.equal(popover, undefined);
      }
      const surface = popover ?? panel;
      const title = layoutEditorPanelHeader(surface);
      assert.equal(panel.x, viewport.x);
      assert.equal(panel.y, viewport.y);
      assert.equal(surface.height, Math.min(desiredHeight, available.height));
      assert.equal(
        scroll.maximum > 0,
        scroll.contentHeight > scroll.viewport.height,
      );
      if (desiredHeight <= available.height)
        assert.equal(scroll.track, undefined);
      assert.ok(panel.x + panel.width <= width);
      assert.ok(panel.y + panel.height <= viewport.y + viewport.height);
      assert.equal(scroll.viewport.x, title.x);
      assert.equal(scroll.viewport.width, title.width);
      assert.equal(header.x, panel.x + 2);
      assert.equal(header.y, panel.y + 2);
      assert.equal(header.width, panel.width - 4);
      assert.ok(
        scroll.viewport.y >= title.y + title.height &&
          scroll.viewport.y <= title.y + title.height + 4,
      );
      if (scroll.viewport.height > 0)
        assert.equal(scroll.viewport.y, title.y + title.height + 4);
      assert.equal(
        scroll.viewport.y + scroll.viewport.height + 2,
        surface.y + surface.height,
      );
    }
  }
});

test("scrolled hit testing follows visible rows and excludes clipped areas, gaps and scrollbar", () => {
  const layout = layoutLayers(1280, 720, 20, 17);
  const viewport = layout.scroll.viewport;
  assert.equal(
    pickLayerRow(layout, { x: viewport.x + 10, y: viewport.y + 1 }),
    0,
  );
  assert.equal(
    pickLayerRow(layout, { x: viewport.x + 10, y: viewport.y + 14 }),
    0,
  );
  assert.equal(
    pickLayerRow(layout, { x: viewport.x + 10, y: viewport.y + 15 }),
    undefined,
  );
  assert.equal(
    pickLayerRow(layout, { x: viewport.x + 10, y: viewport.y + 17 }),
    1,
  );
  assert.equal(
    pickLayerRow(layout, { x: viewport.x + 10, y: viewport.y - 1 }),
    undefined,
  );
  assert.equal(
    pickLayerRow(layout, {
      x: viewport.x + 10,
      y: viewport.y + viewport.height,
    }),
    undefined,
  );
  assert.equal(
    pickLayerRow(layout, {
      x: viewport.x + viewport.width - 4,
      y: viewport.y + 10,
    }),
    undefined,
  );
  const { first, end } = visibleLayerRange(layout);
  assert.equal(first, 0);
  assert.equal(end, Math.ceil((viewport.height + 17) / 34));
  assert.equal(
    pickLayerRow(layout, {
      x: viewport.x + 10,
      y: viewport.y + viewport.height - 1,
    }),
    end - 1,
  );
  assert.ok(layerRowBounds(layout, first).y < viewport.y);
  assert.ok(
    layerRowBounds(layout, end - 1).y + 32 > viewport.y + viewport.height,
  );
});

test("collapsing Layers leaves its trigger and the Properties panel in place", () => {
  const open = layoutLayers(1280, 720, 30, 100);
  const closed = layoutLayers(1280, 720, 30, 100, false);
  assert.deepEqual(closed.header, open.header);
  assert.ok(closed.panel.height < open.panel.height);
  assert.equal(closed.scroll.viewport.height, 0);
  assert.deepEqual(visibleLayerRange(closed), { first: 0, end: 0 });
  const point = {
    x: open.scroll.viewport.x + 5,
    y: open.scroll.viewport.y + 5,
  };
  assert.equal(pickLayerRow(closed, point), undefined);
  const { panel } = layoutPropertiesPanel(1280, 720);
  assert.ok(open.panel.x + open.panel.width < panel.x);
  assert.equal(panel.y, layoutToolbar(1280, 720).panelViewport.y);
});

test("the heading stays fixed while rows use the full body and scroll to the last layer", () => {
  for (const width of [180, 320, 1280]) {
    const height = 720;
    const top = layoutLayers(width, height, 100, 0);
    const bottom = layoutLayers(width, height, 100, 1e6);
    assert.deepEqual(top.header, bottom.header);
    const chrome = layoutToolbar(width, height);
    assert.equal(
      (top.popover ?? top.panel).height,
      (chrome.popoverViewport ?? chrome.layersViewport).height,
    );
    const first = layerRowBounds(top, 0),
      last = layerRowBounds(bottom, 99);
    const title = layoutEditorPanelHeader(top.popover ?? top.panel);
    const bottomSurface = bottom.popover ?? bottom.panel;
    assert.equal(first.y, title.y + title.height + 4);
    assert.ok(
      Math.abs(
        last.y + last.height - (bottomSurface.y + bottomSurface.height - 2),
      ) < 1e-9,
    );
    assert.equal(pickLayerRow(top, { x: first.x + 8, y: first.y + 16 }), 0);
    assert.equal(pickLayerRow(bottom, { x: last.x + 8, y: last.y + 16 }), 99);
    assert.equal(
      pickLayerRow(top, { x: top.header.x + 8, y: top.header.y + 16 }),
      undefined,
    );
  }
});

test("a short inspector below navigation leaves one detail control and a complete layer row usable", () => {
  for (const width of [320, 1280]) {
    const height = 320;
    const current = layoutLayers(width, height, 100, 0);
    const detail = layoutPropertiesPanel(width, height).clip;
    assert.ok(detail.height >= 32);
    assert.ok(current.scroll.viewport.height >= 32);
    const first = layerRowBounds(current, 0);
    assert.ok(
      first.y >= current.scroll.viewport.y &&
        first.y + first.height <=
          current.scroll.viewport.y + current.scroll.viewport.height,
    );
    assert.equal(
      pickLayerRow(current, { x: first.x + 8, y: first.y + first.height / 2 }),
      0,
    );
  }
});

test("small layer lists size the panel to the rows without reserving an action row", () => {
  for (const [count, height] of [
    [0, 72],
    [1, 72],
    [3, 140],
  ]) {
    const current = layoutLayers(1280, 720, count, 0);
    assert.equal(current.panel.height, height);
    assert.equal(
      current.scroll.viewport.height,
      height - current.header.height - 8,
    );
  }
});

test("Layers adds a scrollbar only after one more row exceeds the distance between its toolbars", () => {
  const width = 1280,
    height = 720;
  const { layersViewport } = layoutToolbar(width, height);
  const fitting = layoutLayers(width, height, 15, 100);
  const overflowing = layoutLayers(width, height, 16, 100);
  assert.ok(fitting.panel.height < layersViewport.height);
  assert.equal(fitting.scroll.maximum, 0);
  assert.equal(fitting.scroll.track, undefined);
  assert.deepEqual(overflowing.panel, layersViewport);
  assert.equal(overflowing.scroll.maximum, 2);
  assert.ok(overflowing.scroll.track);
  assert.equal(
    layoutLayers(width, height, 15, overflowing.scroll.offset).scroll.offset,
    0,
  );
});

test("drag insertion targets split row midpoints and exclude the heading, scrollbar and outside points", () => {
  const current = layoutLayers(1280, 720, 20, 0);
  const { viewport } = current.scroll;
  const x = viewport.x + 10;
  for (const [y, expected] of [
    [0, 0],
    [15.9, 0],
    [16, 1],
    [32, 1],
    [33, 1],
    [34, 1],
    [49.9, 1],
    [50, 2],
  ]) {
    assert.equal(
      pickLayerInsertion(current, { x, y: viewport.y + y }),
      expected,
    );
  }
  for (const point of [
    { x: viewport.x - 1, y: viewport.y + 10 },
    { x: viewport.x + current.rowsWidth, y: viewport.y + 10 },
    { x, y: viewport.y - 1 },
    { x, y: viewport.y + viewport.height },
    { x, y: current.header.y + 10 },
  ])
    assert.equal(pickLayerInsertion(current, point), undefined);
  const empty = layoutLayers(1280, 720, 0, 0);
  assert.equal(
    pickLayerInsertion(empty, {
      x: empty.scroll.viewport.x + 10,
      y: empty.scroll.viewport.y + 10,
    }),
    0,
  );
  const padded = layoutLayers(1280, 720, 2, 0);
  padded.scroll.viewport = {
    ...padded.scroll.viewport,
    height: padded.scroll.viewport.height + 40,
  };
  padded.rowClip = { ...padded.rowClip, height: padded.rowClip.height + 40 };
  assert.equal(
    pickLayerInsertion(padded, {
      x: padded.scroll.viewport.x + 10,
      y: padded.scroll.viewport.y + 90,
    }),
    2,
  );
});

test("scrolled drag targets retain original gap indices and insertion lines stay inside the viewport", () => {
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
  assert.equal(
    pickLayerInsertion(bottom, {
      x,
      y: bottom.scroll.viewport.y + bottom.scroll.viewport.height - 1,
    }),
    20,
  );
  assert.equal(
    layerInsertionY(bottom, 20),
    bottom.scroll.viewport.y + bottom.scroll.viewport.height - 1,
  );
  const collapsed = layoutLayers(1280, 0, 20, 0);
  assert.equal(layerInsertionY(collapsed, 0), collapsed.scroll.viewport.y);
});

test("drag edge scrolling accelerates toward the edge and stops outside rows or at a scroll limit", () => {
  const current = layoutLayers(1280, 720, 100, 100);
  const { viewport } = current.scroll;
  const x = viewport.x + 10;
  assert.equal(layerDragScrollVelocity(current, { x, y: viewport.y }), -320);
  assert.equal(
    layerDragScrollVelocity(current, { x, y: viewport.y + 12 }),
    -160,
  );
  assert.equal(layerDragScrollVelocity(current, { x, y: viewport.y + 24 }), 0);
  assert.equal(
    layerDragScrollVelocity(current, {
      x,
      y: viewport.y + viewport.height - 12,
    }),
    160,
  );
  assert.equal(
    layerDragScrollVelocity(current, {
      x,
      y: viewport.y + viewport.height / 2,
    }),
    0,
  );
  for (const point of [
    { x, y: viewport.y - 1 },
    { x, y: viewport.y + viewport.height },
    { x: viewport.x + current.rowsWidth, y: viewport.y + 1 },
  ]) {
    assert.equal(layerDragScrollVelocity(current, point), 0);
  }
  const top = layoutLayers(1280, 720, 100, 0);
  assert.equal(layerDragScrollVelocity(top, { x, y: viewport.y + 1 }), 0);
  const bottom = layoutLayers(1280, 720, 100, 1e6);
  assert.equal(
    layerDragScrollVelocity(bottom, { x, y: viewport.y + viewport.height - 1 }),
    0,
  );
  const short = layoutLayers(1280, 212, 100, 100);
  const shortViewport = short.scroll.viewport;
  assert.ok(shortViewport.height > 0 && shortViewport.height < 48);
  assert.ok(
    layerDragScrollVelocity(short, {
      x,
      y: shortViewport.y + shortViewport.height / 4,
    }) < 0,
  );
  assert.ok(
    layerDragScrollVelocity(short, {
      x,
      y: shortViewport.y + (shortViewport.height * 3) / 4,
    }) > 0,
  );
  assert.equal(
    layerDragScrollVelocity(short, {
      x,
      y: shortViewport.y + shortViewport.height / 2,
    }),
    0,
  );
});

test("scroll clamping and reveal preserve visibility through content changes", () => {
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
  assert.equal(
    pickLayerRow(empty, {
      x: empty.scroll.viewport.x + 8,
      y: empty.scroll.viewport.y + 8,
    }),
    undefined,
  );
  assert.deepEqual(visibleLayerRange(empty), { first: 0, end: 0 });
});

test("scrollbar thumb movement maps to the complete content range", () => {
  const viewport = { x: 10, y: 20, width: 200, height: 200 };
  const scroll = layoutScrollContainer(viewport, 1000, 400);
  assert.equal(scroll.thumb.height, 40);
  assert.equal(scroll.thumb.y, 100);
  assert.equal(scrollOffsetFromThumb(scroll, viewport.y), 0);
  assert.equal(
    scrollOffsetFromThumb(
      scroll,
      viewport.y + viewport.height - scroll.thumb.height,
    ),
    800,
  );
  assert.equal(scrollOffsetFromThumb(scroll, -100), 0);
  assert.equal(scrollOffsetFromThumb(scroll, 1e6), 800);
  assert.equal(scrollOffsetFromThumb(scroll, scroll.thumb.y), scroll.offset);
});

test("short floating panel regions keep both headings within the available height", () => {
  for (const width of [0, 24, 48, 60, 100, 1280]) {
    for (const height of [0, 8, 24, 50, 100]) {
      const chrome = layoutToolbar(width, height);
      for (const [side, viewport] of [
        ["left", chrome.layersViewport],
        ["right", chrome.panelViewport],
      ]) {
        const { panel } = layoutEditorSidebar(chrome, side, 1000, 1);
        assert.ok(Object.values(panel).every(Number.isFinite));
        assert.ok(panel.width >= 0 && panel.height >= 0);
        assert.ok(panel.x >= viewport.x && panel.y >= viewport.y);
        assert.ok(panel.x + panel.width <= viewport.x + viewport.width);
        assert.ok(panel.y + panel.height <= height);
      }
    }
  }
});

test("shared panel content keeps its heading fixed and its body bounded when space runs out", () => {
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

test("large layer lists still address only the visible range and reach the final row", () => {
  const count = 1_000_000;
  const current = layoutLayers(1280, 720, count, Number.MAX_SAFE_INTEGER);
  const { first, end } = visibleLayerRange(current);
  assert.equal(end, count);
  assert.ok(end - first <= Math.ceil(current.rowClip.height / 34) + 1);
  const last = layerRowBounds(current, count - 1);
  assert.equal(
    last.y + last.height,
    current.scroll.viewport.y + current.scroll.viewport.height,
  );
  assert.equal(
    pickLayerRow(current, { x: last.x + 8, y: last.y + 16 }),
    count - 1,
  );
});
