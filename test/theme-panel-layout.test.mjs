import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutThemePanel } from '../src/ui/theme-panel-layout.ts';
import { APP_DOCK_WIDTH, appSidebarBounds, SIDEBAR_PADDING } from '../src/app-layout.ts';

test('theme fills the persistent sidebar and keeps its rows between tabs and footer', () => {
  for (const [width, height] of [[1280, 720], [640, 480], [320, 300]]) {
      const value = layoutThemePanel(width, height, 9);
      const panel = value.panel;
      assert.deepEqual(panel, appSidebarBounds(width, height));
      assert.ok(panel.x >= APP_DOCK_WIDTH);
      assert.equal(panel.y, 0);
      assert.equal(panel.x + panel.width, width);
      assert.equal(panel.height, height);
      assert.equal(value.header.x, panel.x + SIDEBAR_PADDING);
      assert.equal(value.header.y, SIDEBAR_PADDING);
      assert.equal(value.footer.y + value.footer.height, height - SIDEBAR_PADDING);
      assert.ok(value.scroll.viewport.y >= value.tabs.colors.y + value.tabs.colors.height);
      assert.ok(value.scroll.viewport.y + value.scroll.viewport.height <= value.footer.y);
      for (const row of value.rows) {
        assert.ok(row.field.row.x >= panel.x);
        assert.ok(row.field.row.x + row.field.row.width <= panel.x + panel.width);
      }
  }
});

test('sidebar chrome remains within the viewport at narrow or tiny sizes', () => {
  for (const [width, height] of [[100, 200], [50, 60], [0, 0]]) {
    const value = layoutThemePanel(width, height, 9);
    for (const rect of [value.panel, value.header, ...Object.values(value.tabs), value.footer, value.scroll.viewport, ...value.actions]) {
      assert.ok(rect.x >= 0 && rect.y >= 0);
      assert.ok(rect.width >= 0 && rect.height >= 0);
      assert.ok(rect.x + rect.width <= width + 1e-10);
      assert.ok(rect.y + rect.height <= height + 1e-10);
    }
  }
});

test('short panels reach the last field without moving footer controls', () => {
  const first = layoutThemePanel(500, 300, 9);
  const last = layoutThemePanel(500, 300, 9, 1e6);
  assert.ok(last.scroll.maximum > 0);
  assert.equal(last.scroll.offset, last.scroll.maximum);
  assert.deepEqual(last.footer, first.footer);
  const field = last.rows.at(-1).field.row;
  assert.ok(field.y >= last.scroll.viewport.y);
  assert.ok(field.y + field.height <= last.scroll.viewport.y + last.scroll.viewport.height);
});
