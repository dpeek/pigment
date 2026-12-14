import test from "node:test";
import assert from "node:assert/strict";
import { layoutThemePanel } from "../src/ui/theme-panel-layout.ts";
import {
  componentPreviewContent,
  layoutComponentWorkspace,
  layoutScreenNavigation,
} from "../src/app-layout.ts";
import { layoutThemeToolbar } from "../src/ui/theme-toolbar-layout.ts";

test("the page selector and preview share a left edge beside the desktop theme panel", () => {
  for (const width of [560, 608, 779, 1280, 1800]) {
    const {
      navigation,
      navigationViewport,
      preview,
      theme,
      themeViewport,
      toolbarFrame,
    } = layoutComponentWorkspace(width, 720);
    const switcher = layoutScreenNavigation(width, 720, toolbarFrame).bounds;
    const toolbar = layoutThemeToolbar(width, 720).panel;
    assert.equal(theme.width, 300);
    assert.equal(theme.x + theme.width, width);
    assert.equal(themeViewport.x + themeViewport.width, width - 16);
    assert.equal(preview.x, 0);
    assert.equal(preview.width, theme.x);
    assert.equal(preview.y + preview.height, 720);
    assert.equal(navigation.x, componentPreviewContent(preview).left);
    assert.equal(navigation.y, switcher.y + switcher.height + 12);
    assert.equal(navigation.y + navigation.height, preview.y);
    assert.deepEqual([navigation.width, navigation.height], [176, 32]);
    assert.ok(navigationViewport.y + navigationViewport.height <= toolbar.y);
  }
});

test("all compact widths keep the theme rail at the top right and the full preview below the picker", () => {
  for (const [width, height] of [
    [559, 720],
    [390, 844],
    [320, 568],
    [320, 200],
    [220, 500],
    [500, 320],
    [400, 230],
    [180, 240],
  ]) {
    const {
      navigation,
      preview,
      theme,
      themeViewport,
      toolbarFrame,
      navigationViewport,
    } = layoutComponentWorkspace(width, height);
    const switcher = layoutScreenNavigation(width, height, toolbarFrame).bounds;
    const history = layoutThemeToolbar(width, height).panel;
    const beside = theme.x >= switcher.x + switcher.width + 8;
    assert.equal(
      theme.y,
      beside ? switcher.y : switcher.y + switcher.height + 8,
    );
    assert.deepEqual(theme, themeViewport);
    assert.equal(theme.x + theme.width, toolbarFrame.x + toolbarFrame.width);
    assert.ok(theme.y + theme.height <= history.y - 8);
    assert.ok(navigation.y >= switcher.y + switcher.height);
    assert.ok(navigation.x + navigation.width <= theme.x - 8);
    assert.equal(navigation.x, componentPreviewContent(preview).left);
    assert.equal(navigation.y + navigation.height, preview.y);
    assert.ok(preview.y >= theme.y + theme.height);
    assert.equal(preview.y + preview.height, height);
    assert.equal(preview.width, width);
    assert.ok(navigationViewport.x + navigationViewport.width <= theme.x - 8);
    assert.ok(navigationViewport.y + navigationViewport.height <= history.y);
  }
});

test("tiny workspace rectangles stay within the available space", () => {
  for (const width of [0, 8, 100, 320, 500, 1280])
    for (const height of [0, 8, 80, 200, 720]) {
      const current = layoutComponentWorkspace(width, height);
      for (const bounds of [
        current.navigation,
        current.preview,
        current.theme,
        current.navigationViewport,
        current.themeViewport,
        current.toolbarFrame,
      ]) {
        assert.ok(Object.values(bounds).every(Number.isFinite));
        assert.ok(
          bounds.x >= 0 &&
            bounds.y >= 0 &&
            bounds.width >= 0 &&
            bounds.height >= 0,
        );
        assert.ok(
          bounds.x + bounds.width <= width + 1e-9 &&
            bounds.y + bounds.height <= height + 1e-9,
        );
      }
    }
});

const rows = {
  colors: Array(9).fill(36),
  spacing: Array(7).fill(36),
  typography: [36, 52, 52, 52, 36, 36],
};

test("floating theme panels scroll to screen edges with internal padding while history actions stay in the workspace", () => {
  for (const [width, height] of [
    [1280, 720],
    [640, 480],
    [560, 300],
  ]) {
    const { panel, scroll, sections, surfaceClip, contentPadding } =
      layoutThemePanel(width, height, rows);
    const workspace = layoutComponentWorkspace(width, height);
    assert.deepEqual(panel, workspace.theme);
    assert.deepEqual(scroll.viewport, {
      ...workspace.themeViewport,
      y: panel.y,
      width: panel.x + panel.width - workspace.themeViewport.x,
      height: panel.height,
    });
    assert.deepEqual(contentPadding, {
      top: workspace.themeViewport.y - panel.y,
      bottom:
        panel.y +
        panel.height -
        workspace.themeViewport.y -
        workspace.themeViewport.height,
    });
    assert.equal(sections.colors.header.x, scroll.viewport.x + 2);
    assert.equal(sections.colors.header.y, workspace.themeViewport.y + 2);
    const toolbar = layoutThemeToolbar(width, height).panel;
    const frame = workspace.toolbarFrame;
    assert.equal(toolbar.x + toolbar.width, frame.x + frame.width);
    assert.equal(toolbar.y + toolbar.height, frame.y + frame.height);
    assert.ok(
      toolbar.x + toolbar.width < workspace.themeViewport.x ||
        toolbar.y + toolbar.height < workspace.themeViewport.y,
      "history controls stay left of, or above, the resting panels",
    );
    assert.equal(
      scroll.viewport.y + scroll.viewport.height,
      panel.y + panel.height,
      "clipping follows the inspector boundary rather than its resting panel margins",
    );
    assert.equal(surfaceClip.y, scroll.viewport.y);
    assert.equal(
      surfaceClip.height,
      scroll.viewport.height,
      "panel paint stays within its interactive scrolling area",
    );
    assert.equal(
      sections.spacing.panel.y,
      sections.colors.panel.y + sections.colors.panel.height + 8,
    );
    assert.equal(
      scroll.contentHeight,
      contentPadding.top +
        contentPadding.bottom +
        16 +
        Object.values(sections).reduce(
          (height, section) => height + section.panel.height,
          0,
        ),
    );
    const moving = layoutThemePanel(
      width,
      height,
      rows,
      contentPadding.top / 2,
    );
    assert.equal(
      moving.sections.colors.panel.y,
      workspace.themeViewport.y - moving.scroll.offset,
    );
    assert.ok(
      moving.sections.colors.panel.y < workspace.themeViewport.y,
      "a scrolling panel crosses the former clipping edge",
    );
    assert.ok(moving.sections.colors.panel.y >= moving.surfaceClip.y);
    assert.equal(
      moving.sections.colors.clip.y,
      panel.y,
      "panel content remains visible between the old margin and the screen edge",
    );
    for (const key of Object.keys(rows)) {
      const { header, body } = sections[key];
      assert.deepEqual(sections[key].panel, {
        x: header.x - 2,
        y: header.y - 2,
        width: header.width + 4,
        height: header.height + body.height + 4,
      });
      assert.equal(body.x, header.x);
      assert.equal(body.width, header.width);
      assert.deepEqual(
        sections[key].rows.map((row) => row.bounds.height),
        rows[key],
      );
      const first = sections[key].rows[0].bounds,
        last = sections[key].rows.at(-1).bounds;
      assert.equal(first.x, body.x);
      assert.equal(first.width, body.width);
      assert.equal(first.y, body.y + 4);
      assert.equal(last.y + last.height, body.y + body.height);
      for (const row of sections[key].rows) {
        assert.equal(row.label.x, row.bounds.x + (key === "colors" ? 40 : 8));
        assert.ok(
          row.bounds.y >= sections[key].header.y + sections[key].header.height,
        );
        assert.equal(
          row.field.row.x + row.field.row.width,
          body.x + body.width,
        );
      }
    }
    const collapsed = layoutThemePanel(width, height, { ...rows, colors: [] });
    assert.equal(collapsed.sections.colors.rows.length, 0);
    const colorsHeight = 4 + 9 * 36 + 8 * 8;
    assert.equal(
      collapsed.sections.spacing.header.y,
      sections.spacing.header.y - colorsHeight,
    );
    assert.equal(
      collapsed.scroll.contentHeight,
      scroll.contentHeight - colorsHeight,
    );
  }
});

test("panel widths and outer margins stay equal when the scrollbar appears", () => {
  for (const [width, height] of [
    [1280, 720],
    [640, 480],
    [560, 500],
  ]) {
    const overflowing = layoutThemePanel(width, height, rows);
    const fitting = layoutThemePanel(width, height, {
      colors: [],
      spacing: [],
      typography: [],
    });
    const { themeViewport } = layoutComponentWorkspace(width, height);
    assert.ok(overflowing.scroll.thumb);
    assert.equal(fitting.scroll.thumb, undefined);
    for (const current of [overflowing, fitting]) {
      for (const section of Object.values(current.sections)) {
        assert.equal(section.panel.x, themeViewport.x);
        assert.equal(
          section.panel.width,
          themeViewport.width,
          "scrollbar visibility does not change panel or control widths",
        );
        const margin = width - section.panel.x - section.panel.width;
        assert.equal(margin, current.contentPadding.top);
        assert.equal(margin, current.contentPadding.bottom);
      }
    }
    const panelRight =
      overflowing.sections.colors.panel.x +
      overflowing.sections.colors.panel.width;
    for (const bounds of [overflowing.scroll.track, overflowing.scroll.thumb]) {
      assert.ok(
        bounds.x >= panelRight,
        "the scrollbar occupies the existing outer margin",
      );
      assert.ok(bounds.x + bounds.width <= width);
    }
  }
});

test("the scrolling viewport remains within even a very small window", () => {
  for (const [width, height] of [
    [100, 200],
    [50, 60],
    [1280, 8],
    [100, 100],
    [32, 80],
    [0, 0],
  ]) {
    const value = layoutThemePanel(width, height, rows);
    for (const rect of [value.panel, value.scroll.viewport]) {
      assert.ok(Object.values(rect).every(Number.isFinite));
      assert.ok(
        rect.x >= 0 && rect.y >= 0 && rect.width >= 0 && rect.height >= 0,
      );
      assert.ok(rect.x + rect.width <= width && rect.y + rect.height <= height);
    }
    assert.ok(
      Object.values(value.contentPadding).every(
        (padding) => Number.isFinite(padding) && padding >= 0,
      ),
    );
    assert.ok(
      value.contentPadding.top + value.contentPadding.bottom <=
        value.scroll.viewport.height,
    );
    const panelRight =
      value.sections.colors.panel.x + value.sections.colors.panel.width;
    const gutter =
      value.scroll.viewport.x + value.scroll.viewport.width - panelRight;
    if (gutter < 8) {
      assert.equal(
        value.scroll.track,
        undefined,
        "hide scroll controls when the outer margin cannot contain them",
      );
      assert.equal(value.scroll.thumb, undefined);
      const scrolled = layoutThemePanel(width, height, rows, 1e6);
      if (value.compact)
        assert.equal(
          scrolled.scroll.maximum,
          0,
          "the rail stays fixed while its popovers scroll",
        );
      else assert.ok(scrolled.scroll.maximum > 0);
      assert.equal(scrolled.scroll.offset, scrolled.scroll.maximum);
    } else if (value.scroll.track) {
      assert.ok(value.scroll.track.x >= panelRight);
      assert.ok(value.scroll.track.x + value.scroll.track.width <= width);
    }
    for (const { body, rows } of Object.values(value.sections)) {
      for (const row of rows) {
        assert.ok(
          row.bounds.x >= body.x &&
            row.bounds.x + row.bounds.width <= body.x + body.width,
        );
        for (const rect of [row.field.row, row.swatch, row.label]) {
          assert.ok(
            rect.width >= 0 &&
              rect.x >= row.bounds.x &&
              rect.x + rect.width <= row.bounds.x + row.bounds.width,
          );
        }
      }
    }
  }
});

test("scrolling preserves leading and trailing panel padding in short inspectors", () => {
  for (const [width, height] of [
    [560, 300],
    [600, 200],
    [640, 200],
  ]) {
    const first = layoutThemePanel(width, height, rows);
    const last = layoutThemePanel(width, height, rows, 1e6);
    assert.ok(last.scroll.maximum > 0);
    assert.equal(last.scroll.offset, last.scroll.maximum);
    assert.equal(
      first.sections.colors.header.y,
      first.scroll.viewport.y + first.contentPadding.top + 2,
    );
    const final = last.sections.typography.rows.at(-1).bounds;
    assert.equal(
      final.y + final.height + 2 + last.contentPadding.bottom,
      last.scroll.viewport.y + last.scroll.viewport.height,
    );
  }
});

test("short inspectors clamp scrolling to the currently revealed content, including mid-collapse", () => {
  const end = (fraction) =>
    layoutThemePanel(560, 300, rows, 1e6, {
      colors: 1,
      spacing: 1,
      typography: fraction,
    });
  const full = end(1),
    half = end(0.5),
    closed = end(0);
  const height = full.sections.typography.body.height;
  assert.equal(half.scroll.offset, full.scroll.offset - height / 2);
  assert.equal(half.scroll.offset, closed.scroll.offset + height / 2);
  const { body, clip } = half.sections.typography;
  assert.equal(
    half.sections.typography.panel.height,
    half.sections.typography.header.height + body.height + 4,
  );
  const closedHeader = closed.sections.typography.header;
  assert.deepEqual(closed.sections.typography.panel, {
    x: closedHeader.x - 2,
    y: closedHeader.y - 2,
    width: closedHeader.width + 4,
    height: closedHeader.height + 4,
  });
  assert.deepEqual(half.contentPadding, full.contentPadding);
  assert.deepEqual(closed.contentPadding, full.contentPadding);
  const bottom =
    half.scroll.viewport.y +
    half.scroll.viewport.height -
    half.contentPadding.bottom;
  assert.equal(body.y + body.height + 2, bottom);
  assert.equal(clip.y + clip.height + 2, bottom);
  assert.equal(
    half.sections.typography.rows.at(-1).bounds.height,
    rows.typography.at(-1),
  );
});

test("compact theme popovers have independent scroll space beside a fixed rail", () => {
  const width = 390,
    height = 300;
  const closed = layoutThemePanel(width, height, rows, 0, {
    colors: 0,
    spacing: 0,
    typography: 0,
  });
  const open = layoutThemePanel(
    width,
    height,
    rows,
    0,
    { colors: 1, spacing: 0, typography: 0 },
    { colors: 1e5 },
  );
  for (const key of Object.keys(rows))
    assert.deepEqual(open.sections[key].panel, closed.sections[key].panel);
  const {
    panel,
    popover,
    body,
    bodyScroll,
    rows: colors,
  } = open.sections.colors;
  assert.equal(panel.width, panel.height);
  assert.ok(popover.x + popover.width + 8 <= panel.x);
  const switcher = layoutScreenNavigation(width, height).bounds,
    toolbar = layoutThemeToolbar(width, height).panel;
  assert.equal(panel.y, switcher.y);
  assert.ok(popover.y >= switcher.y + switcher.height + 8);
  assert.ok(popover.y + popover.height + 8 <= toolbar.y);
  assert.ok(bodyScroll.offset > 0);
  assert.equal(bodyScroll.offset, bodyScroll.maximum);
  assert.equal(
    colors.at(-1).bounds.y + colors.at(-1).bounds.height,
    body.y + body.height,
  );
});
