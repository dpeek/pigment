import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutThemePanel } from '../src/ui/theme-panel-layout.ts';
import { APP_DOCK_WIDTH, layoutComponentWorkspace, SIDEBAR_PADDING } from '../src/app-layout.ts';

test('component panes switch from three columns to horizontal navigation, then a bottom inspector', () => {
  const desktop = layoutComponentWorkspace(1280, 720);
  assert.deepEqual(desktop, {
    navigation: { x: 48, y: 0, width: 176, height: 720 },
    preview: { x: 224, y: 0, width: 756, height: 720 },
    theme: { x: 980, y: 0, width: 300, height: 720 }, horizontal: false,
  });
  assert.equal(layoutComponentWorkspace(828, 720).horizontal, false);
  assert.equal(layoutComponentWorkspace(827, 720).horizontal, true);
  const medium = layoutComponentWorkspace(608, 480);
  assert.deepEqual(medium, {
    navigation: { x: 48, y: 0, width: 260, height: 80 },
    preview: { x: 48, y: 80, width: 260, height: 400 },
    theme: { x: 308, y: 0, width: 300, height: 480 }, horizontal: true,
  });
  for (const [width, height, themeHeight, navHeight] of [[607, 720, 272, 48], [320, 500, 200, 80],
    [320, 300, 184, 80], [320, 200, 124, 80], [220, 500, 200, 112]]) {
    const { navigation, preview, theme, horizontal } = layoutComponentWorkspace(width, height);
    assert.ok(horizontal && preview.height > 0);
    assert.deepEqual(theme, { x: APP_DOCK_WIDTH, y: height - themeHeight, width: width - APP_DOCK_WIDTH, height: themeHeight });
    assert.equal(navigation.width, theme.width);
    assert.equal(navigation.height, Math.min(navHeight, Math.floor(theme.y / 2)));
    assert.deepEqual(preview, { x: navigation.x, y: navigation.height, width: navigation.width, height: theme.y - navigation.height });
  }
});

test('short landscape windows preserve preview height beside the inspector', () => {
  const { navigation, preview, theme, horizontal } = layoutComponentWorkspace(500, 320);
  assert.ok(horizontal);
  assert.deepEqual(navigation, { x: 48, y: 0, width: 212, height: 80 });
  assert.deepEqual(preview, { x: 48, y: 80, width: 212, height: 240 });
  assert.deepEqual(theme, { x: 260, y: 0, width: 240, height: 320 });

  assert.equal(layoutComponentWorkspace(448, 399).theme.y, 0);
  assert.ok(layoutComponentWorkspace(447, 399).theme.y > 0);
  assert.ok(layoutComponentWorkspace(500, 400).theme.y > 0);
});

const rows = { colors: Array(9).fill(36), spacing: Array(7).fill(36), typography: [36, 52, 52, 52, 36, 36] };

test('headers and expanded rows fill one padded theme viewport', () => {
  for (const [width, height] of [[1280, 720], [640, 480], [320, 300]]) {
    const { panel, scroll, sections } = layoutThemePanel(width, height, rows);
    assert.deepEqual(panel, layoutComponentWorkspace(width, height).theme);
    assert.equal(sections.colors.header.x, panel.x + SIDEBAR_PADDING);
    assert.equal(sections.colors.header.y, scroll.viewport.y);
    assert.equal(scroll.viewport.y + scroll.viewport.height, panel.y + panel.height - SIDEBAR_PADDING);
    for (const key of Object.keys(rows)) {
      assert.deepEqual(sections[key].rows.map((row) => row.bounds.height), rows[key]);
      for (const row of sections[key].rows) {
        assert.ok(row.bounds.y >= sections[key].header.y + sections[key].header.height);
        assert.ok(row.field.row.x >= panel.x && row.field.row.x + row.field.row.width <= panel.x + panel.width);
      }
    }
    const collapsed = layoutThemePanel(width, height, { ...rows, colors: [] });
    assert.equal(collapsed.sections.colors.rows.length, 0);
    assert.equal(collapsed.sections.spacing.header.y, sections.spacing.header.y - 9 * 40);
    assert.equal(collapsed.scroll.contentHeight, scroll.contentHeight - 9 * 40);
  }
});

test('the scrolling viewport remains within even a very small window', () => {
  for (const [width, height] of [[100, 200], [50, 60], [0, 0]]) {
    const value = layoutThemePanel(width, height, rows);
    for (const rect of [value.panel, value.scroll.viewport]) {
      assert.ok(rect.x >= 0 && rect.y >= 0 && rect.width >= 0 && rect.height >= 0);
      assert.ok(rect.x + rect.width <= width && rect.y + rect.height <= height);
    }
    for (const { header, rows } of Object.values(value.sections)) {
      for (const row of rows) {
        assert.ok(row.bounds.x >= header.x && row.bounds.x + row.bounds.width <= header.x + header.width);
        for (const rect of [row.field.row, row.swatch, row.label]) {
          assert.ok(rect.width >= 0 && rect.x >= row.bounds.x && rect.x + rect.width <= row.bounds.x + row.bounds.width);
        }
      }
    }
  }
});

test('scrolling reaches the first header and the last typography row in short inspectors', () => {
  for (const [width, height] of [[500, 300], [320, 200], [640, 200]]) {
    const first = layoutThemePanel(width, height, rows);
    const last = layoutThemePanel(width, height, rows, 1e6);
    assert.ok(last.scroll.maximum > 0);
    assert.equal(last.scroll.offset, last.scroll.maximum);
    assert.equal(first.sections.colors.header.y, first.scroll.viewport.y);
    const final = last.sections.typography.rows.at(-1).bounds;
    assert.equal(final.y + final.height, last.scroll.viewport.y + last.scroll.viewport.height);
  }
});

test('short inspectors clamp scrolling to the currently revealed content, including mid-collapse', () => {
  const end = (fraction) => layoutThemePanel(420, 300, rows, 1e6, { colors: 1, spacing: 1, typography: fraction });
  const full = end(1), half = end(0.5), closed = end(0);
  const height = full.sections.typography.body.height;
  assert.equal(half.scroll.offset, full.scroll.offset - height / 2);
  assert.equal(half.scroll.offset, closed.scroll.offset + height / 2);
  const { body, clip } = half.sections.typography;
  const bottom = half.scroll.viewport.y + half.scroll.viewport.height;
  assert.equal(body.y + body.height, bottom);
  assert.equal(clip.y + clip.height, bottom);
  assert.equal(half.sections.typography.rows.at(-1).bounds.height, rows.typography.at(-1));
});
