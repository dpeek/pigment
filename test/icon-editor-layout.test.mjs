import test from "node:test";
import assert from "node:assert/strict";
import {
  layoutIconEditor,
  iconPointToScreen,
  draggedIconPoint,
} from "../src/screens/icon-editor-layout.ts";
import { layoutScreenNavigation } from "../src/app-layout.ts";
import { layoutEditorTopChrome } from "../src/editor/top-chrome-layout.ts";
import { resetTypography, updateTypography } from "../src/ui/typography.ts";
import { resetMetrics, updateMetric } from "../src/ui/metrics.ts";
import { MAX_ZOOM, MIN_ZOOM, worldToScreen } from "../src/core/camera.ts";

test("the full icon canvas keeps its initial artboard fit clear of floating chrome", () => {
  const viewBox = { x: -3, y: 4, width: 24, height: 24 };
  for (const [width, height] of [
    [260, 568],
    [320, 568],
    [559, 720],
    [560, 720],
    [704, 805],
    [1280, 720],
    [1920, 1080],
  ]) {
    const current = layoutIconEditor(width, height, viewBox);
    const expanded = layoutIconEditor(width, height, viewBox, false, {
      previewExpansion: 1,
      appearanceExpansion: 1,
    });
    const sceneEditor = layoutEditorTopChrome(width, height);
    const margin = width <= 420 ? 8 : 16;
    assert.equal(current.viewport.x, 0);
    assert.deepEqual(current.body, current.viewport);
    assert.equal(Object.hasOwn(current, "back"), false);
    assert.ok(current.scale > 0 && current.scale <= 20);
    assert.equal(current.artboard.width, current.artboard.height);
    assert.ok(current.artboard.x >= current.fitBounds.x);
    assert.ok(
      current.artboard.x + current.artboard.width <=
        current.fitBounds.x + current.fitBounds.width,
    );
    assert.ok(current.artboard.y >= current.header.y + current.header.height);
    assert.equal(
      current.artboard.x + current.artboard.width / 2,
      current.fitBounds.x + current.fitBounds.width / 2,
    );
    const [modes, actions] = current.toolbar.panels;
    if (width < 560) {
      assert.ok(current.artboard.y + current.artboard.height <= modes.y - 12);
      assert.ok(current.artboard.x + current.artboard.width <= actions.x - 12);
    } else {
      assert.ok(
        current.artboard.y + current.artboard.height <=
          current.toolbar.panel.y - 12,
      );
    }
    assert.equal(modes.x, current.toolbarFrame.x);
    assert.ok(
      Math.abs(
        actions.x +
          actions.width -
          current.toolbarFrame.x -
          current.toolbarFrame.width,
      ) < 1e-9,
    );
    assert.equal(
      modes.y + modes.height,
      current.toolbarFrame.y + current.toolbarFrame.height,
    );
    assert.equal(
      actions.y + actions.height,
      current.toolbarFrame.y + current.toolbarFrame.height,
    );
    assert.deepEqual(current.toolbarFrame, sceneEditor.toolbarFrame);
    assert.equal(
      current.toolbarFrame.x + current.toolbarFrame.width,
      width - margin,
    );
    assert.ok(modes.x + modes.width < actions.x);
    for (const button of current.toolbar.buttons) {
      assert.ok(button.x >= 0 && button.x + button.width <= width);
      if (width >= 560)
        assert.ok(button.y >= current.fitBounds.y + current.fitBounds.height);
      assert.ok(button.y + button.height <= height);
      assert.ok(button.hitBounds.x >= current.toolbarFrame.x - 1e-9);
      assert.ok(
        button.hitBounds.x + button.hitBounds.width <=
          current.toolbarFrame.x + current.toolbarFrame.width + 1e-9,
      );
    }
    const navigation = layoutScreenNavigation(
      width,
      height,
      current.toolbarFrame,
      true,
    ).bounds;
    assert.deepEqual(current.navigation, navigation);
    const zoom = current.zoomToolbar.panel;
    assert.equal(zoom.x + zoom.width, width - margin);
    assert.equal(expanded.previewPanel.panel.y, zoom.y + zoom.height + 8);
    for (const [key, contentHeight] of [
      ["previewPanel", 80],
      ["appearancePanel", 112],
    ]) {
      const { panel, popover, header, body, clip } = expanded[key];
      assert.equal(panel.x + panel.width, width - margin);
      if (width < 560) {
        assert.deepEqual(panel, current[key].panel);
        assert.equal(popover.x + popover.width + 8, panel.x);
        assert.equal(popover.width, Math.min(276, panel.x - margin - 8));
        assert.ok(popover.y >= zoom.y + zoom.height + 8);
        assert.ok(popover.y + popover.height + 8 <= actions.y);
      } else {
        assert.equal(popover, undefined);
        assert.equal(panel.x, sceneEditor.panelViewport.x);
        assert.equal(panel.width, sceneEditor.panelViewport.width);
      }
      assert.ok(panel.y + panel.height + 8 <= actions.y);
      assert.equal(header.x, panel.x + 2);
      assert.equal(header.y, panel.y + 2);
      assert.equal(header.width, panel.width - 4);
      assert.equal(header.height, 32);
      const surface = popover ?? panel;
      assert.equal(body.x, surface.x + 2);
      assert.equal(body.width, surface.width - 4);
      assert.equal(body.y, surface.y + 2 + header.height + 4);
      assert.equal(body.height, contentHeight);
      assert.equal(body.y + body.height + 2, surface.y + surface.height);
      assert.deepEqual(clip, body);
      assert.ok(
        panel.y >= navigation.y + navigation.height ||
          panel.x >= navigation.x + navigation.width + 8,
      );
      const resting = current[key].panel;
      assert.equal(resting.width, width < 560 ? resting.height : panel.width);
      assert.equal(resting.x + resting.width, panel.x + panel.width);
      assert.ok(
        current.fitBounds.x + current.fitBounds.width <= resting.x - 12 ||
          current.fitBounds.y >= resting.y + resting.height + 12,
        "the fitted artboard clears the resting panels",
      );
    }
    assert.equal(
      current.appearancePanel.panel.y,
      current.previewPanel.panel.y + current.previewPanel.panel.height + 8,
    );
    assert.deepEqual(current.appearance, current.appearancePanel.body);
    const { bounds, icon, label } = current.previewTile;
    assert.deepEqual(bounds, current.previewPanel.body);
    assert.equal(icon.width, 32);
    assert.equal(icon.height, 32);
    assert.equal(icon.x + icon.width / 2, bounds.x + bounds.width / 2);
    assert.equal(icon.y, bounds.y + 8);
    assert.equal(label.x, bounds.x + 8);
    assert.equal(label.y, bounds.y + 52);
    assert.equal(label.width, bounds.width - 16);
    assert.equal(label.height, 20);
    assert.deepEqual(
      iconPointToScreen(
        { x: viewBox.x, y: viewBox.y },
        viewBox,
        current.artboard,
      ),
      { x: current.artboard.x, y: current.artboard.y },
    );
    assert.deepEqual(
      iconPointToScreen(
        { x: viewBox.x + 12, y: viewBox.y + 12 },
        viewBox,
        current.artboard,
      ),
      {
        x: current.artboard.x + current.artboard.width / 2,
        y: current.artboard.y + current.artboard.height / 2,
      },
    );
  }
  for (const [width, height] of [
    [0, 0],
    [12, 20],
    [100, 80],
    [320, 180],
    [NaN, Infinity],
  ]) {
    const current = layoutIconEditor(width, height, viewBox);
    for (const bounds of [
      current.navigation,
      current.body,
      current.fitBounds,
      current.artboard,
      current.previewTile.bounds,
      current.previewTile.icon,
      current.previewTile.label,
      ...Object.values(current.previewPanel),
      ...Object.values(current.appearancePanel),
    ]) {
      assert.ok(Object.values(bounds).every(Number.isFinite));
      assert.ok(bounds.width >= 0 && bounds.height >= 0);
      assert.ok(bounds.x >= 0 && bounds.y >= 0);
      assert.ok(bounds.x + bounds.width <= current.viewport.width + 1e-9);
      assert.ok(bounds.y + bounds.height <= current.viewport.height + 1e-9);
    }
  }
});

test("dragging preserves pointer grab offset and snaps in icon units independently of fitted scale", () => {
  const original = { x: 3.25, y: 6.8 };
  const start = { x: 150.5, y: 200 };
  for (const scale of [5, 12.5, 20]) {
    const current = { x: start.x + 1.4 * scale, y: start.y - 2.1 * scale };
    assert.deepEqual(draggedIconPoint(original, start, current, scale, true), {
      x: 5,
      y: 5,
    });
    const unsnapped = draggedIconPoint(original, start, current, scale, false);
    assert.ok(Math.abs(unsnapped.x - 4.65) < 1e-10);
    assert.ok(Math.abs(unsnapped.y - 4.7) < 1e-10);
  }
  assert.equal(
    draggedIconPoint(original, start, { x: 200, y: 300 }, 0, true),
    original,
  );
});

test("icon camera movement transforms the fitted artboard while all editing controls stay fixed", () => {
  const viewBox = { x: -3, y: 4, width: 24, height: 24 };
  const near = (actual, expected) =>
    assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
  for (const [width, height] of [
    [260, 568],
    [320, 568],
    [704, 805],
    [1280, 720],
    [3840, 2160],
  ]) {
    const fitted = layoutIconEditor(width, height, viewBox);
    assert.deepEqual(fitted.artboard, fitted.baseArtboard);
    assert.equal(fitted.scale, fitted.baseScale);
    for (const camera of [
      { x: 120, y: -80, zoom: 1 },
      { x: -400, y: 50, zoom: MIN_ZOOM },
      { x: 100, y: -200, zoom: MAX_ZOOM },
    ]) {
      const current = layoutIconEditor(width, height, viewBox, false, {
        camera,
      });
      const origin = worldToScreen(camera, fitted.artboard);
      assert.deepEqual(current.artboard, {
        ...origin,
        width: fitted.artboard.width * camera.zoom,
        height: fitted.artboard.height * camera.zoom,
      });
      assert.equal(current.scale, fitted.baseScale * camera.zoom);
      for (const key of [
        "baseArtboard",
        "baseScale",
        "body",
        "fitBounds",
        "header",
        "navigation",
        "toolbar",
        "toolbarFrame",
        "previewTile",
        "previewPanel",
        "appearancePanel",
      ]) {
        assert.deepEqual(current[key], fitted[key], key);
      }
      const point = { x: 7, y: 9 };
      const expected = worldToScreen(
        camera,
        iconPointToScreen(point, viewBox, fitted.artboard),
      );
      const actual = iconPointToScreen(point, viewBox, current.artboard);
      near(actual.x, expected.x);
      near(actual.y, expected.y);
      assert.deepEqual(
        current.zoomToolbar.buttons.map(({ action }) => action),
        [
          ...(camera.zoom > MIN_ZOOM ? ["zoom-out"] : []),
          "zoom-reset",
          ...(camera.zoom < MAX_ZOOM ? ["zoom-in"] : []),
        ],
      );
      near(
        current.zoomToolbar.panel.x + current.zoomToolbar.panel.width,
        fitted.toolbarFrame.x + fitted.toolbarFrame.width,
      );
    }
    for (const camera of [
      { x: Infinity, y: 0, zoom: 1 },
      { x: 0, y: NaN, zoom: 1 },
      { x: 0, y: 0, zoom: 0 },
      { x: 0, y: 0, zoom: NaN },
    ]) {
      assert.deepEqual(
        layoutIconEditor(width, height, viewBox, false, { camera }).artboard,
        fitted.artboard,
      );
    }
  }
  assert.deepEqual(layoutIconEditor(1280, 720, viewBox).baseArtboard, {
    x: 248,
    y: 120,
    width: 480,
    height: 480,
  });
  assert.deepEqual(layoutIconEditor(704, 805, viewBox).baseArtboard, {
    x: 32,
    y: 234.5,
    width: 336,
    height: 336,
  });
});

test("icon zoom stays clear of contextual navigation, inspectors and bottom tools in narrow or short windows", (t) => {
  t.after(resetTypography);
  t.after(resetMetrics);
  const overlaps = (a, b) =>
    a.width > 0 &&
    a.height > 0 &&
    b.width > 0 &&
    b.height > 0 &&
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y;
  for (const baseSize of [14, 28]) {
    updateTypography({ baseSize });
    for (const padding of [7, 24]) {
      updateMetric("toolbarPadding", padding);
      for (const [width, height] of [
        [180, 568],
        [260, 568],
        [300, 568],
        [320, 568],
        [552, 720],
        [704, 805],
        [1280, 200],
        [320, 80],
        [20, 20],
        [0, 0],
      ]) {
        for (const zoom of [MIN_ZOOM, 1, MAX_ZOOM]) {
          const current = layoutIconEditor(
            width,
            height,
            { x: 0, y: 0, width: 24, height: 24 },
            true,
            { camera: { x: 0, y: 0, zoom } },
          );
          const panel = current.zoomToolbar.panel;
          const navigation = layoutScreenNavigation(
            width,
            height,
            current.toolbarFrame,
            true,
          ).bounds;
          for (const other of [
            navigation,
            current.previewPanel.panel,
            current.appearancePanel.panel,
            ...current.toolbar.panels,
          ]) {
            assert.equal(
              overlaps(panel, other),
              false,
              JSON.stringify({
                width,
                height,
                baseSize,
                padding,
                panel,
                other,
              }),
            );
          }
          for (const bounds of [
            panel,
            ...current.zoomToolbar.buttons.map(({ hitBounds }) => hitBounds),
          ]) {
            assert.ok(Object.values(bounds).every(Number.isFinite));
            assert.ok(
              bounds.width >= 0 &&
                bounds.height >= 0 &&
                bounds.x >= 0 &&
                bounds.y >= 0,
            );
            assert.ok(
              bounds.x + bounds.width <= width + 1e-9 &&
                bounds.y + bounds.height <= height + 1e-9,
            );
          }
          if (panel.height > 0 && current.previewPanel.panel.height > 0) {
            assert.ok(
              current.previewPanel.panel.y >= panel.y + panel.height + 8 - 1e-9,
            );
          }
        }
      }
    }
  }
});

test("contextual handle modes share a fitted toolbar without moving the artboard", () => {
  const viewBox = { x: 0, y: 0, width: 24, height: 24 };
  for (const [width, height] of [
    [320, 568],
    [559, 720],
    [560, 720],
    [704, 805],
    [1280, 720],
  ]) {
    const normal = layoutIconEditor(width, height, viewBox);
    const modes = layoutIconEditor(width, height, viewBox, true);
    assert.deepEqual(modes.artboard, normal.artboard);
    assert.deepEqual(
      modes.toolbar.buttons.map((button) => button.action),
      [
        "select",
        "pen",
        "snap",
        "handles-free",
        "handles-aligned",
        "handles-mirrored",
        "delete",
        "undo",
        "redo",
        "reset",
      ],
    );
    for (const [index, panel] of modes.toolbar.panels.entries()) {
      const group =
        index === 0
          ? modes.toolbar.buttons.slice(0, 3)
          : modes.toolbar.buttons.slice(3);
      const [first] = group;
      const compact = width < 560;
      const vertical = compact && index === 1;
      let end = vertical ? panel.y : panel.x;
      for (const button of group) {
        assert.ok(button.x + button.width <= width);
        assert.ok(button.width > 0 && button.height > 0);
        assert.equal(button.width, button.height);
        if (compact) assert.equal(button.width, 32);
        if (vertical) {
          assert.equal(button.x, first.x);
          assert.ok(button.y >= end);
          assert.equal(button.hitBounds.x, panel.x);
          assert.equal(button.hitBounds.width, panel.width);
          end = button.y + button.height;
        } else {
          assert.equal(button.y, first.y);
          assert.ok(button.x >= end);
          assert.equal(button.hitBounds.y, panel.y);
          assert.equal(button.hitBounds.height, panel.height);
          end = button.x + button.width;
        }
      }
    }
  }
});

test("selection availability and accordion animation never move the fitted artboard", () => {
  const viewBox = { x: 0, y: 0, width: 24, height: 24 };
  for (const [width, height] of [
    [320, 568],
    [704, 805],
    [1280, 720],
    [320, 240],
  ]) {
    const open = layoutIconEditor(width, height, viewBox, true, {
      previewExpansion: 1,
      appearanceExpansion: 1,
    });
    const availability = { select: true, pen: true, snap: true, reset: true };
    const fewerActions = layoutIconEditor(width, height, viewBox, true, {
      availability,
      previewExpansion: 1,
      appearanceExpansion: 1,
    });
    assert.ok(open.artboard.width > 0 && open.artboard.height > 0);
    for (const layout of [open, fewerActions]) {
      const [modes, actions] = layout.toolbar.panels;
      for (const { panel } of [layout.previewPanel, layout.appearancePanel]) {
        assert.ok(panel.y + panel.height + 8 <= actions.y + 1e-9);
        assert.ok(
          panel.x >= modes.x + modes.width ||
            panel.y + panel.height + 8 <= modes.y + 1e-9,
        );
      }
    }
    for (const previewExpansion of [0, 0.4, 1]) {
      for (const appearanceExpansion of [0, 0.6, 1]) {
        for (const showAppearance of [false, true]) {
          const current = layoutIconEditor(width, height, viewBox, true, {
            availability,
            previewExpansion,
            appearanceExpansion,
            showAppearance,
          });
          assert.deepEqual(current.artboard, open.artboard);
          assert.deepEqual(current.body, open.body);
          assert.deepEqual(current.fitBounds, open.fitBounds);
          assert.deepEqual(current.toolbarFrame, open.toolbarFrame);
          assert.equal(current.scale, open.scale);
          assert.deepEqual(current.previewTile, fewerActions.previewTile);
          assert.equal(current.appearance.width, fewerActions.appearance.width);
          assert.equal(
            current.appearance.height,
            fewerActions.appearance.height,
          );
          assert.ok(
            current.previewPanel.clip.height <=
              fewerActions.previewPanel.clip.height,
          );
          assert.ok(
            current.appearancePanel.clip.height <=
              fewerActions.appearancePanel.clip.height,
          );
          assert.deepEqual(
            current.toolbar.buttons.map(({ action }) => action),
            ["select", "pen", "snap", "reset"],
          );
          const [modes, actions] = current.toolbar.panels;
          assert.equal(modes.x, current.toolbarFrame.x);
          assert.ok(
            Math.abs(
              actions.x +
                actions.width -
                current.toolbarFrame.x -
                current.toolbarFrame.width,
            ) < 1e-9,
          );
          for (const inspector of [
            current.previewPanel,
            current.appearancePanel,
          ]) {
            const surface = inspector.popover ?? inspector.panel;
            if (inspector.clip.height > 0)
              assert.ok(
                inspector.clip.y + inspector.clip.height <=
                  surface.y + surface.height - 2 + 1e-9,
              );
          }
          if (!showAppearance) {
            assert.equal(current.appearancePanel.panel.height, 0);
            assert.equal(current.appearancePanel.clip.height, 0);
          }
        }
      }
    }
    const empty = layoutIconEditor(width, height, viewBox, false, {
      availability: { select: true, pen: true, snap: true },
    });
    assert.deepEqual(empty.artboard, open.artboard);
    assert.deepEqual(
      empty.toolbar.buttons.map(({ action }) => action),
      ["select", "pen", "snap"],
    );
    assert.equal(empty.toolbar.panels[1].width, 0);
    assert.equal(empty.toolbar.panels[1].height, 0);
  }
});

test("icon editor header clears the app toolbar at enlarged typography sizes", (t) => {
  t.after(resetTypography);
  const viewBox = { x: 0, y: 0, width: 24, height: 24 };
  for (const baseSize of [14, 28]) {
    updateTypography({ baseSize });
    for (const [width, height] of [
      [320, 720],
      [704, 805],
      [1280, 720],
    ]) {
      const current = layoutIconEditor(width, height, viewBox);
      const navigation = layoutScreenNavigation(
        width,
        height,
        current.toolbarFrame,
        true,
      ).bounds;
      assert.deepEqual(current.navigation, navigation);
      const preview = current.previewPanel.panel;
      assert.ok(
        preview.y >= navigation.y + navigation.height ||
          preview.x >= navigation.x + navigation.width + 8,
      );
      assert.ok(current.artboard.y >= current.header.height);
      if (width < 560) {
        const [modes, actions] = current.toolbar.panels;
        assert.ok(
          current.artboard.y + current.artboard.height <= modes.y - 12 + 1e-9,
        );
        assert.ok(
          current.artboard.x + current.artboard.width <= actions.x - 12 + 1e-9,
        );
      } else
        assert.ok(
          current.artboard.y + current.artboard.height <=
            current.toolbar.panel.y - 12 + 1e-9,
        );
    }
  }
});

test("short icon editors keep top navigation and bottom actions in separate hit regions", (t) => {
  t.after(resetTypography);
  t.after(resetMetrics);
  const viewBox = { x: 0, y: 0, width: 24, height: 24 };
  for (const baseSize of [14, 28]) {
    updateTypography({ baseSize });
    for (const padding of [7, 24]) {
      updateMetric("toolbarPadding", padding);
      for (const [width, height] of [
        [1280, 200],
        [1280, 120],
        [1280, 100],
        [320, 200],
        [320, 80],
        [20, 20],
        [0, 0],
      ]) {
        for (const modes of [false, true]) {
          const { toolbar, toolbarFrame } = layoutIconEditor(
            width,
            height,
            viewBox,
            modes,
          );
          const navigation = layoutScreenNavigation(
            width,
            height,
            toolbarFrame,
            true,
          ).bounds;
          assert.ok(toolbar.panel.y >= navigation.y + navigation.height - 1e-9);
          assert.ok(toolbar.panel.y + toolbar.panel.height <= height + 1e-9);
          for (const button of toolbar.buttons) {
            assert.ok(
              button.hitBounds.y >= navigation.y + navigation.height - 1e-9,
            );
            assert.ok(
              button.hitBounds.y + button.hitBounds.height <= height + 1e-9,
            );
          }
        }
      }
    }
  }
});
