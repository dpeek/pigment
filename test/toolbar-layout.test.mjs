import assert from "node:assert/strict";
import test from "node:test";
import {
  containsPoint,
  layoutToolbar,
  pickToolbarButton,
  toolbarTooltip,
} from "../src/editor/toolbar-layout.ts";
import { renderTooltip } from "../src/ui/tooltip.ts";
import {
  appToolbarFrame,
  appWorkspaceBounds,
  layoutComponentWorkspace,
  layoutScreenNavigation,
} from "../src/app-layout.ts";
import { layoutThemeToolbar } from "../src/ui/theme-toolbar-layout.ts";
import { resetMetrics, updateMetric } from "../src/ui/metrics.ts";
import { resetTypography, updateTypography } from "../src/ui/typography.ts";
import {
  layoutActionToolbarInBounds,
  pickActionToolbarButton,
} from "../src/ui/action-toolbar-layout.ts";
import { EDITOR_PANEL_GAP } from "../src/editor/panel-layout.ts";
import { layoutBoardToolbar } from "../src/board/share.ts";
import { layoutZoomToolbar } from "../src/editor/zoom-toolbar-layout.ts";
import { layoutEditorTopChrome } from "../src/editor/top-chrome-layout.ts";
import { layoutIconEditor } from "../src/screens/icon-editor-layout.ts";

globalThis.OffscreenCanvas = class {
  getContext() {
    return {
      measureText(text) {
        const size = Number(this.font.match(/([\d.]+)px/)[1]);
        return {
          width: (text.length * size) / 2,
          actualBoundingBoxAscent: size * 0.7,
        };
      },
    };
  }
};

test("theme actions stay at the bottom right and clear navigation at live sizes", (t) => {
  t.after(resetTypography);
  t.after(resetMetrics);
  for (const baseSize of [14, 28]) {
    updateTypography({ baseSize });
    for (const [width, height] of [
      [1440, 850],
      [500, 320],
      [390, 720],
      [390, 170],
      [40, 0],
    ]) {
      const { toolbarFrame: frame } = layoutComponentWorkspace(width, height);
      const navigation = layoutScreenNavigation(width, height, frame).bounds;
      const { panel, buttons } = layoutThemeToolbar(width, height);
      assert.deepEqual(
        buttons.map((button) => button.action),
        ["undo", "redo", "reset"],
      );
      assert.equal(panel.x + panel.width, frame.x + frame.width);
      assert.equal(panel.y + panel.height, frame.y + frame.height);
      assert.ok(panel.x >= 0);
      assert.ok(panel.y >= navigation.y + navigation.height);
      assert.ok(panel.y + panel.height <= height + 1e-9);
      for (const button of buttons) {
        assert.ok(
          button.x >= panel.x &&
            button.x + button.width <= panel.x + panel.width + 1e-9,
        );
        assert.ok(
          button.y >= panel.y &&
            button.y + button.height <= panel.y + panel.height + 1e-9,
        );
        assert.equal(button.width, button.height);
      }
    }
  }
  const previous = layoutThemeToolbar(1440, 850);
  updateMetric("toolbarGap", 12);
  const current = layoutThemeToolbar(1440, 850);
  assert.equal(current.panel.width - previous.panel.width, 16);
});

test("theme toolbar availability compacts contiguous hit cells and hides the empty surface", () => {
  const full = layoutThemeToolbar(1280, 720);
  for (const availability of [
    { undo: true },
    { redo: true, reset: true },
    { reset: true },
    {},
  ]) {
    const current = layoutThemeToolbar(1280, 720, availability);
    assert.deepEqual(
      current.buttons.map(({ action }) => action),
      ["undo", "redo", "reset"].filter((action) => availability[action]),
    );
    assert.equal(
      current.panel.x + current.panel.width,
      full.panel.x + full.panel.width,
    );
    if (!current.buttons.length) {
      assert.deepEqual(current.panels, []);
      assert.equal(current.panel.width, 0);
      assert.equal(current.panel.height, 0);
      assert.equal(
        pickActionToolbarButton(current, { x: full.panel.x, y: full.panel.y }),
        undefined,
      );
      continue;
    }
    assert.equal(current.panel.height, full.panel.height);
    assert.ok(current.panel.width < full.panel.width);
    for (const [index, button] of current.buttons.entries()) {
      assert.equal(button.cornerRadius, button.height / 2);
      assert.equal(button.hitBounds.y, current.panel.y);
      assert.equal(button.hitBounds.height, current.panel.height);
      assert.equal(
        button.hitBounds.x,
        index
          ? current.buttons[index - 1].hitBounds.x +
              current.buttons[index - 1].hitBounds.width
          : current.panel.x,
      );
      assert.equal(
        pickActionToolbarButton(current, {
          x: button.hitBounds.x,
          y: current.panel.y,
        })?.action,
        button.action,
      );
    }
    const last = current.buttons.at(-1).hitBounds;
    assert.equal(last.x + last.width, current.panel.x + current.panel.width);
  }
});

const allActions = {
  hasSelection: true,
  canFrameSelection: true,
  canUnframeSelection: true,
  canUndo: true,
  canRedo: true,
  ordering: {
    "send-to-back": true,
    "send-backward": true,
    "bring-forward": true,
    "bring-to-front": true,
  },
};
const modesAndSnap = ["select", "rectangle", "text", "icon", "snap"];
const actions = (layout) => layout.buttons.map((button) => button.action);
const center = (bounds) => ({
  x: bounds.x + bounds.width / 2,
  y: bounds.y + bounds.height / 2,
});

test("editable boards place Insert Select with the tools and the Preview eye directly after Snap", () => {
  for (const width of [375, 620, 1280]) {
    const layout = layoutToolbar(width, 720, {
      ...allActions,
      canInsertComponents: true,
      canPreview: true,
    });
    assert.deepEqual(actions(layout).slice(0, 11), [
      "select",
      "rectangle",
      "text",
      "icon",
      "insertSelect",
      "insertCheckbox",
      "insertTextInput",
      "insertField",
      "insertButton",
      "snap",
      "preview",
    ]);
    const [select, checkbox, textInput, field, button, , preview] =
      layout.buttons.slice(4);
    assert.equal(select.icon, "chevrons-up-down");
    assert.equal(checkbox.icon, "square-check");
    assert.equal(textInput.icon, "square-letter-i");
    assert.equal(field.icon, "case-sensitive");
    assert.equal(button.icon, "square-mouse-pointer");
    assert.equal(
      pickToolbarButton(layout, center(select))?.action,
      "insertSelect",
    );
    assert.equal(preview.icon, "eye");
    assert.equal(pickToolbarButton(layout, center(preview))?.action, "preview");
    assert.ok(
      preview.x + preview.width <=
        layout.panels[0].x + layout.panels[0].width + 1e-9,
    );
  }
});

test("modes stay in a bottom row and selection actions switch from a column to a row at 560 pixels", () => {
  for (const width of [375, 420, 515, 559, 560, 620, 675, 720, 1280]) {
    const compact = width < 560;
    for (const availability of [{}, { hasSelection: true }, allActions]) {
      const current = layoutToolbar(width, 720, availability);
      const [modes, selection] = current.panels;
      const frame = appToolbarFrame(width, 720);
      assert.equal(modes.x, frame.x);
      assert.ok(
        Math.abs(selection.x + selection.width - frame.x - frame.width) < 1e-9,
      );
      assert.ok(modes.x + modes.width <= selection.x);
      assert.equal(selection.y + selection.height, frame.y + frame.height);
      if (compact) assert.equal(modes.height, selection.width);
      else assert.equal(modes.height, selection.height);
      assert.equal(modes.y + modes.height, frame.y + frame.height);
      assert.deepEqual(
        actions(current).slice(0, modesAndSnap.length),
        modesAndSnap,
      );
      assert.ok(
        selection.x - modes.x - modes.width >= current.iconSize - 1e-9,
        "the panels retain a scaled gap even in narrow windows",
      );
      for (let i = 0; i < current.buttons.length; i++) {
        const button = current.buttons[i];
        const panel = i < modesAndSnap.length ? modes : selection;
        const vertical = compact && panel === selection;
        assert.ok(button.width > 0);
        assert.equal(button.width, button.height);
        assert.equal(
          button.width,
          current.buttons[0].width,
          "all actions occupy the same square slot",
        );
        assert.ok(current.iconSize < button.width);
        if (compact)
          assert.equal(
            button.width,
            32,
            "ordinary phones fit full-size tools and actions",
          );
        assert.ok(button.x >= panel.x);
        assert.ok(button.x + button.width <= panel.x + panel.width + 1e-9);
        assert.ok(button.y >= panel.y);
        assert.ok(button.y + button.height <= panel.y + panel.height + 1e-9);
        if (i !== 0 && i !== modesAndSnap.length) {
          const previous = current.buttons[i - 1];
          if (vertical) {
            assert.equal(button.x, previous.x);
            assert.ok(button.y >= previous.y + previous.height);
          } else {
            assert.equal(button.y, previous.y);
            assert.ok(button.x >= previous.x + previous.width);
          }
        }
        const cross = vertical ? "x" : "y";
        assert.ok(
          Math.abs(
            button[cross] +
              button.cornerRadius -
              panel[cross] -
              panel.cornerRadius,
          ) < 1e-9,
        );
      }
    }
  }
});

test("editor toolbars clear app navigation in short windows and at enlarged theme sizes", (t) => {
  t.after(resetTypography);
  t.after(resetMetrics);
  for (const baseSize of [14, 28]) {
    updateTypography({ baseSize });
    for (const padding of [7, 24]) {
      updateMetric("toolbarPadding", padding);
      for (const width of [320, 700, 1280]) {
        for (const height of [0, 40, 80, 120, 200]) {
          const navigation = layoutScreenNavigation(
            width,
            height,
            layoutEditorTopChrome(width, height).toolbarFrame,
          ).bounds;
          for (const availability of [{}, allActions]) {
            for (const panel of layoutToolbar(width, height, availability)
              .panels) {
              assert.ok(panel.y >= navigation.y + navigation.height - 1e-9);
              assert.ok(panel.y + panel.height <= height + 1e-9);
            }
          }
        }
      }
    }
  }
});

test("floating editor panels clear the action toolbars at live sizes and leave the full canvas width available", (t) => {
  t.after(resetTypography);
  t.after(resetMetrics);
  for (const baseSize of [14, 28]) {
    updateTypography({ baseSize });
    for (const padding of [7, 24]) {
      updateMetric("toolbarPadding", padding);
      for (const [width, height] of [
        [320, 568],
        [700, 400],
        [1280, 720],
      ]) {
        const navigation = layoutScreenNavigation(
          width,
          height,
          layoutEditorTopChrome(width, height).toolbarFrame,
        ).bounds;
        const margin = width <= 420 ? 8 : 16;
        assert.deepEqual(appWorkspaceBounds(width, height), {
          x: 0,
          y: 0,
          width,
          height,
        });
        const zoom = layoutZoomToolbar(width, height).panel;
        for (const availability of [{}, allActions]) {
          const toolbar = layoutToolbar(width, height, availability);
          const { panelViewport: region, layersViewport } = toolbar;
          assert.equal(region.x + region.width, width - margin);
          assert.ok(region.width <= 276);
          assert.equal(layersViewport.x, margin);
          assert.ok(layersViewport.y >= navigation.y + navigation.height);
          assert.ok(
            layersViewport.y + layersViewport.height <= toolbar.panels[0].y,
          );
          if (region.x < navigation.x + navigation.width + EDITOR_PANEL_GAP) {
            assert.ok(region.y >= navigation.y + navigation.height);
          } else assert.ok(region.y >= margin);
          assert.ok(region.y >= zoom.y + zoom.height + EDITOR_PANEL_GAP - 1e-9);
          for (const panel of toolbar.panels) {
            if (
              region.height &&
              region.x < panel.x + panel.width + EDITOR_PANEL_GAP
            ) {
              assert.ok(
                region.y + region.height + EDITOR_PANEL_GAP <= panel.y + 1e-9,
              );
            }
          }
        }
      }
    }
  }
});

test("editor, icon, and component toolbars use their shared frame corners without covering inspectors", (t) => {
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
  const near = (actual, expected) =>
    assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
  for (const baseSize of [14, 28]) {
    updateTypography({ baseSize });
    for (const padding of [7, 24]) {
      updateMetric("toolbarPadding", padding);
      for (const [width, height] of [
        [1280, 720],
        [704, 805],
        [556, 400],
        [390, 720],
        [320, 240],
        [1280, 100],
        [20, 20],
        [0, 0],
      ]) {
        const editor = layoutEditorTopChrome(width, height);
        const toolbar = layoutToolbar(width, height, allActions);
        const icon = layoutIconEditor(
          width,
          height,
          { x: 0, y: 0, width: 24, height: 24 },
          true,
        );
        const components = layoutComponentWorkspace(width, height);
        const cases = [
          {
            frame: editor.toolbarFrame,
            panels: [toolbar.layersViewport, toolbar.panelViewport],
            bottom: toolbar.panels,
            navigation: editor.navigation,
            topRight: layoutZoomToolbar(width, height).panel,
          },
          {
            frame: icon.toolbarFrame,
            panels: [icon.previewPanel.panel, icon.appearancePanel.panel],
            bottom: icon.toolbar.panels,
            navigation: icon.navigation,
            topRight: icon.zoomToolbar.panel,
          },
          {
            frame: components.toolbarFrame,
            panels: [components.themeViewport],
            bottom: [layoutThemeToolbar(width, height).panel],
            navigation: layoutScreenNavigation(
              width,
              height,
              components.toolbarFrame,
            ).bounds,
          },
        ];
        for (const { frame, panels, bottom, navigation, topRight } of cases) {
          near(navigation.x, frame.x);
          near(navigation.y, frame.y);
          for (const [index, toolbar] of bottom.entries()) {
            near(toolbar.y + toolbar.height, frame.y + frame.height);
            if (bottom.length === 2 && index === 0) near(toolbar.x, frame.x);
            else near(toolbar.x + toolbar.width, frame.x + frame.width);
            assert.equal(overlaps(toolbar, navigation), false);
            if (topRight) assert.equal(overlaps(toolbar, topRight), false);
            for (const panel of panels)
              assert.equal(overlaps(toolbar, panel), false);
          }
          if (bottom.length === 2)
            assert.equal(overlaps(bottom[0], bottom[1]), false);
          if (topRight) {
            near(topRight.x + topRight.width, frame.x + frame.width);
            assert.equal(overlaps(topRight, navigation), false);
            for (const panel of panels)
              assert.equal(overlaps(topRight, panel), false);
          }
          for (const rect of [
            navigation,
            ...bottom,
            ...panels,
            ...(topRight ? [topRight] : []),
          ]) {
            assert.ok(rect.x >= 0 && rect.y >= 0);
            assert.ok(
              rect.x + rect.width <= width + 1e-9 &&
                rect.y + rect.height <= height + 1e-9,
            );
          }
        }
      }
    }
  }
});

test("both toolbars share the live label scale and shrink together under width constraints", (t) => {
  t.after(resetTypography);
  for (const [baseSize, interval, iconSize, buttonSize] of [
    [14, "standard", 16, 32],
    [14, "subtle", 17, 35],
    [28, "standard", 33, 67],
  ]) {
    updateTypography({ baseSize, interval });
    const wide = layoutToolbar(1600, 720, allActions);
    assert.equal(wide.iconSize, iconSize);
    for (const button of wide.buttons) {
      assert.equal(button.width, buttonSize);
      assert.equal(button.height, buttonSize);
    }

    const narrow = layoutToolbar(560, 720, allActions);
    assert.ok(narrow.iconSize > 0 && narrow.iconSize < iconSize);
    for (const button of narrow.buttons) {
      assert.equal(button.width, button.height);
      assert.ok(
        Math.abs(narrow.iconSize / button.height - iconSize / buttonSize) <
          1e-9,
      );
      assert.equal(pickToolbarButton(narrow, center(button)), button);
    }
    assert.ok(
      narrow.panels[0].x + narrow.panels[0].width <= narrow.panels[1].x,
    );
  }
});

test("toolbar tooltips stay within the viewport, above rows and beside the phone action column", () => {
  for (const width of [180, 320, 515, 560, 1280]) {
    for (const availability of [{}, allActions]) {
      const current = layoutToolbar(width, 720, availability);
      for (const button of current.buttons) {
        const left = modesAndSnap.includes(button.action),
          panel = current.panels[left ? 0 : 1];
        const vertical = !left && width < 560;
        const anchor = vertical
          ? { ...button, x: panel.x, width: panel.width }
          : { ...button, y: panel.y, height: panel.height };
        const side = vertical ? "left" : "top";
        const tooltip = renderTooltip(
          { anchor, side, label: button.label },
          width,
          720,
          () => 142.5,
          8.5,
        ).rectangles[0];
        assert.ok(tooltip.x >= 8);
        assert.ok(tooltip.x + tooltip.width <= width - 8);
        if (!vertical) assert.ok(tooltip.y + tooltip.height <= panel.y);
        else if (width >= 320) assert.ok(tooltip.x + tooltip.width <= panel.x);
        assert.equal(tooltip.width, Math.min(167, width - 16));
        const hit = pickToolbarButton(current, {
          x: tooltip.x + tooltip.width / 2,
          y: tooltip.y + 10,
        });
        assert.notEqual(hit, button);
        const modes = current.panels[0];
        if (!vertical || modes.x + modes.width + tooltip.width + 8 <= panel.x)
          assert.equal(hit, undefined);
      }
    }
  }
});

test("toolbar button hitboxes include spacing and padding while the gap between panels remains canvas", () => {
  for (const availability of [{}, allActions]) {
    const current = layoutToolbar(1280, 720, availability);
    const [modes, selection] = current.panels;
    for (const button of current.buttons)
      assert.equal(
        pickToolbarButton(current, center(button))?.action,
        button.action,
      );
    const first = current.buttons[0];
    const buttonGap = {
      x: first.x + first.width + 2,
      y: first.y + first.height / 2,
    };
    assert.equal(containsPoint(modes, buttonGap), true);
    assert.equal(
      pickToolbarButton(current, buttonGap),
      current.buttons[1],
      "the midpoint belongs to the next button",
    );
    assert.equal(
      pickToolbarButton(current, { x: modes.x, y: modes.y }),
      first,
      "outer padding belongs to the first button",
    );
    assert.equal(
      pickToolbarButton(current, {
        x: modes.x + modes.width - 0.01,
        y: modes.y + modes.height - 0.01,
      }),
      current.buttons[modesAndSnap.length - 1],
      "outer padding belongs to the last button",
    );
    const canvasGap = {
      x: (modes.x + modes.width + selection.x) / 2,
      y: center(modes).y,
    };
    assert.equal(
      current.panels.some((panel) => containsPoint(panel, canvasGap)),
      false,
    );
    assert.equal(pickToolbarButton(current, canvasGap), undefined);
    assert.equal(
      current.panels.some((panel) => containsPoint(panel, { x: 30, y: 100 })),
      false,
    );
  }
});

function assertContiguousHits(
  current,
  panel,
  buttons,
  pick = pickToolbarButton,
  vertical = false,
) {
  const [along, length, across, breadth] = vertical
    ? ["y", "height", "x", "width"]
    : ["x", "width", "y", "height"];
  const point = (a, b) => ({ [along]: a, [across]: b });
  const last = buttons.at(-1).hitBounds;
  assert.equal(buttons[0].hitBounds[along], panel[along]);
  assert.ok(
    Math.abs(last[along] + last[length] - panel[along] - panel[length]) < 1e-9,
  );
  for (const [index, button] of buttons.entries()) {
    const hit = button.hitBounds;
    assert.equal(hit[across], panel[across]);
    assert.equal(hit[breadth], panel[breadth]);
    assert.ok(hit[along] <= button[along] + 1e-9);
    assert.ok(
      hit[along] + hit[length] >= button[along] + button[length] - 1e-9,
    );
    assert.equal(
      pick(current, point(center(hit)[along], panel[across])),
      button,
      "hitbox covers the near edge padding",
    );
    assert.equal(
      pick(
        current,
        point(center(hit)[along], panel[across] + panel[breadth] - 0.001),
      ),
      button,
      "hitbox covers the far edge padding",
    );
    if (index === 0) continue;
    const previous = buttons[index - 1];
    const boundary = (previous[along] + previous[length] + button[along]) / 2;
    assert.equal(
      hit[along],
      boundary,
      "the visual gap is divided at its midpoint",
    );
    assert.ok(
      Math.abs(
        previous.hitBounds[along] + previous.hitBounds[length] - boundary,
      ) < 1e-9,
    );
    const epsilon = Math.min(
      0.001,
      previous[length] / 100,
      button[length] / 100,
    );
    const nextToButton = pick(
      current,
      point(boundary - epsilon, center(hit)[across]),
    );
    assert.equal(nextToButton, previous);
    assert.equal(
      pick(current, point(boundary, center(hit)[across])),
      button,
      "touching hitboxes have one owner at their shared boundary",
    );
    assert.equal(
      pick(current, point(boundary + epsilon, center(hit)[across])),
      button,
    );
  }
  assert.equal(
    pick(current, { x: panel.x - 0.001, y: center(panel).y }),
    undefined,
  );
  assert.equal(
    pick(current, { x: panel.x + panel.width, y: center(panel).y }),
    undefined,
  );
  assert.equal(
    pick(current, { x: center(panel).x, y: panel.y - 0.001 }),
    undefined,
  );
  assert.equal(
    pick(current, { x: center(panel).x, y: panel.y + panel.height }),
    undefined,
  );
}

test("split toolbar rows and columns have contiguous hitboxes across buttons and action groups", (t) => {
  t.after(resetTypography);
  t.after(resetMetrics);
  for (const baseSize of [14, 28]) {
    updateTypography({ baseSize });
    for (const gap of [0, 4, 12]) {
      updateMetric("toolbarGap", gap);
      for (const width of [375, 515, 1280, 1800]) {
        for (const availability of [{}, allActions]) {
          const current = layoutToolbar(width, 720, availability);
          if (current.panels[0].width === 0 || current.panels[0].height === 0)
            continue;
          assertContiguousHits(
            current,
            current.panels[0],
            current.buttons.slice(0, modesAndSnap.length),
          );
          assertContiguousHits(
            current,
            current.panels[1],
            current.buttons.slice(modesAndSnap.length),
            pickToolbarButton,
            width < 560,
          );
          const [left, right] = current.panels;
          const gapPoint = {
            x: (left.x + left.width + right.x) / 2,
            y: center(left).y,
          };
          assert.equal(
            pickToolbarButton(current, gapPoint),
            undefined,
            "hitboxes never bridge the canvas between panels",
          );
        }
      }
    }
  }
});

test("shared single-panel toolbar hitboxes cover group gaps without changing unequal visual widths", () => {
  const groups = [
    { actions: ["first", "second"], gapBefore: 0 },
    { actions: ["third", "fourth"], gapBefore: 12 },
  ];
  for (const width of [80, 180, 600]) {
    const current = layoutActionToolbarInBounds(
      { x: 48, y: 20, width, height: 300 },
      groups,
      { second: 64, fourth: 48 },
    );
    assertContiguousHits(
      current,
      current.panel,
      current.buttons,
      pickActionToolbarButton,
    );
    const [first, second, third, fourth] = current.buttons;
    assert.equal(second.width, first.width * 2);
    assert.equal(third.width, first.width);
    assert.equal(fourth.width, first.width * 1.5);
    assert.equal(first.height, third.height);
    if (width === 600) {
      assert.deepEqual(
        current.buttons.map(({ width, height }) => [width, height]),
        [
          [32, 32],
          [64, 32],
          [32, 32],
          [48, 32],
        ],
      );
      assert.equal(second.x - first.x - first.width, 4);
      assert.equal(third.x - second.x - second.width, 12);
    }
  }
});

test("only available selection, ordering, and history actions occupy the right toolbar", () => {
  for (const [availability, expected] of [
    [{}, ["reset"]],
    [{ hasSelection: true }, ["duplicate", "delete", "reset"]],
    [
      { hasSelection: true, canFrameSelection: true },
      ["frameSelection", "duplicate", "delete", "reset"],
    ],
    [
      { hasSelection: true, canUnframeSelection: true },
      ["unframeSelection", "duplicate", "delete", "reset"],
    ],
    [{ canFrameSelection: true, canUnframeSelection: true }, ["reset"]],
    [{ canUndo: true }, ["undo", "reset"]],
    [{ canRedo: true }, ["redo", "reset"]],
    [
      {
        hasSelection: true,
        ordering: { "bring-forward": true, "bring-to-front": true },
      },
      ["duplicate", "delete", "bring-forward", "bring-to-front", "reset"],
    ],
    [{ ordering: allActions.ordering }, ["reset"]],
    [
      { hasSelection: true, tool: "rectangle", ordering: allActions.ordering },
      ["duplicate", "delete", "reset"],
    ],
    [
      allActions,
      [
        "frameSelection",
        "unframeSelection",
        "duplicate",
        "delete",
        "send-to-back",
        "send-backward",
        "bring-forward",
        "bring-to-front",
        "undo",
        "redo",
        "reset",
      ],
    ],
  ]) {
    assert.deepEqual(actions(layoutToolbar(1280, 720, availability)), [
      ...modesAndSnap,
      ...expected,
    ]);
  }
  const selected = layoutToolbar(1280, 720, allActions);
  const empty = layoutToolbar(1280, 720);
  assert.deepEqual(
    selected.panels[0],
    empty.panels[0],
    "selection changes leave the mode toolbar anchored",
  );
  assert.ok(
    empty.panels[1].width < selected.panels[1].width,
    "unavailable actions leave no empty slots",
  );
  for (const button of selected.buttons.slice(modesAndSnap.length, -1)) {
    assert.equal(pickToolbarButton(empty, center(button)), undefined);
  }
});

test("each toolbar preserves natural spacing and nested radii", () => {
  for (const [availability, selectionWidth, selectionOffsets] of [
    [{}, 46, [7]],
    [{ canUndo: true, canRedo: true }, 118, [7, 43, 79]],
    [allActions, 414, [7, 43, 79, 115, 155, 191, 227, 263, 303, 339, 375]],
  ]) {
    const result = layoutToolbar(1280, 720, availability);
    const [modes, selection] = result.panels;
    assert.deepEqual(modes, {
      x: 16,
      y: 658,
      width: 190,
      height: 46,
      cornerRadius: 23,
    });
    assert.deepEqual(selection, {
      x: 1264 - selectionWidth,
      y: 658,
      width: selectionWidth,
      height: 46,
      cornerRadius: 23,
    });
    assert.deepEqual(
      result.buttons
        .slice(0, modesAndSnap.length)
        .map((button) => button.x - modes.x),
      [7, 43, 79, 115, 151],
    );
    assert.deepEqual(
      result.buttons
        .slice(modesAndSnap.length)
        .map((button) => button.x - selection.x),
      selectionOffsets,
    );
    for (const button of result.buttons) {
      assert.equal(button.y, 665);
      assert.equal(button.cornerRadius, 16);
    }
  }
});

test("split toolbar geometry stays finite and bounded for tiny or empty workspaces", () => {
  for (const width of [
    0,
    8,
    16,
    24,
    40,
    120,
    180,
    320,
    348,
    375,
    1280,
    NaN,
    Infinity,
  ]) {
    for (const height of [0, 8, 32, 720]) {
      for (const availability of [{}, allActions]) {
        const result = layoutToolbar(width, height, availability);
        const workspace = appWorkspaceBounds(width, height);
        assert.ok(
          [
            result.panel,
            ...result.panels,
            ...result.buttons,
            ...result.buttons.map((button) => button.hitBounds),
          ].every(
            (bounds) =>
              [bounds.x, bounds.y, bounds.width, bounds.height].every(
                Number.isFinite,
              ) &&
              bounds.width >= 0 &&
              bounds.height >= 0,
          ),
        );
        assert.ok(result.iconSize >= 0 && Number.isFinite(result.iconSize));
        for (const panel of result.panels) {
          assert.ok(panel.x >= workspace.x - 1e-9);
          assert.ok(
            panel.x + panel.width <= workspace.x + workspace.width + 1e-9,
          );
          assert.ok(panel.y >= workspace.y);
          assert.ok(
            panel.y + panel.height <= workspace.y + workspace.height + 1e-9,
          );
        }
        assert.ok(
          result.panels[0].x + result.panels[0].width <=
            result.panels[1].x + 1e-9,
        );
        for (const button of result.buttons) {
          const panel =
            result.panels[modesAndSnap.includes(button.action) ? 0 : 1];
          assert.ok(button.hitBounds.x >= panel.x - 1e-9);
          assert.ok(
            button.hitBounds.x + button.hitBounds.width <=
              panel.x + panel.width + 1e-9,
          );
        }
        if (workspace.width === 0 || workspace.height === 0) {
          assert.equal(
            pickToolbarButton(result, center(result.panels[0])),
            undefined,
          );
          assert.equal(
            pickToolbarButton(result, center(result.panels[1])),
            undefined,
          );
        }
      }
    }
  }
});

test("an empty shared toolbar has no hit targets, including in tiny bounds", () => {
  for (const width of [0, 8, 600]) {
    for (const height of [0, 8, 300]) {
      const current = layoutActionToolbarInBounds(
        { x: 48, y: 0, width, height },
        [],
      );
      assert.deepEqual(current.buttons, []);
      assert.equal(
        pickActionToolbarButton(current, center(current.panel)),
        undefined,
      );
    }
  }
});

test("a toolbar reduced to padding does not expose invisible buttons as hit targets", () => {
  for (const width of [0, 8, 16, 20, 28, 30]) {
    const current = layoutActionToolbarInBounds(
      { x: 48, y: 0, width, height: 100 },
      [{ actions: ["first", "second"], gapBefore: 0 }],
    );
    assert.ok(current.buttons.every((button) => button.width === 0));
    if (width > 16)
      assert.ok(
        current.panel.width > 0,
        "the empty panel still has visible padding",
      );
    for (const button of current.buttons)
      assert.equal(
        pickActionToolbarButton(current, center(button.hitBounds)),
        undefined,
      );
    assert.equal(
      pickActionToolbarButton(current, center(current.panel)),
      undefined,
    );
  }
});

test("Unframe selection has a distinct icon and platform-specific shortcut tooltip", () => {
  const button = layoutToolbar(1280, 720, allActions).buttons.find(
    (button) => button.action === "unframeSelection",
  );
  assert.equal(button.icon, "unframe");
  assert.deepEqual(toolbarTooltip("unframeSelection", true), {
    label: "Unframe selection",
    shortcut: "⇧⌘G",
  });
  assert.deepEqual(toolbarTooltip("unframeSelection", false), {
    label: "Unframe selection",
    shortcut: "Ctrl+Shift+G",
  });
});

test("ordering actions retain their labels and platform-specific shortcut tooltips", () => {
  for (const [action, label, apple, other] of [
    ["send-to-back", "Send to back", "⇧⌘[", "Ctrl+Shift+["],
    ["send-backward", "Send backward", "⌘[", "Ctrl+["],
    ["bring-forward", "Bring forward", "⌘]", "Ctrl+]"],
    ["bring-to-front", "Bring to front", "⇧⌘]", "Ctrl+Shift+]"],
  ]) {
    assert.deepEqual(toolbarTooltip(action, true), { label, shortcut: apple });
    assert.deepEqual(toolbarTooltip(action, false), { label, shortcut: other });
  }
});

test("tooltip sizing uses the fractional widths of its action and shortcut on a single line", () => {
  const button = layoutToolbar(320, 568, allActions).buttons[0];
  const measure = (text) => (text === "V" ? 16 : 43.25);
  const drawing = renderTooltip(
    { anchor: button, label: "Select", shortcut: "V" },
    320,
    568,
    measure,
    8.5,
  );
  const [panel] = drawing.rectangles;
  const [label, shortcut] = drawing.layers[0].labels;
  assert.equal(panel.width, Math.ceil(12 + 43.25 + 6 + 16 + 12));
  assert.equal(panel.x, 8);
  assert.equal(label.x, panel.x + 12);
  assert.equal(shortcut.x, label.x + 43.25 + 6);
  assert.equal(label.y, shortcut.y);
  const reset = renderTooltip(
    { anchor: button, label: "Reset" },
    320,
    568,
    measure,
    8.5,
  );
  assert.equal(reset.rectangles[0].width, 68);
  assert.equal(
    reset.rectangles[0].height,
    25,
    "cap height plus vertical padding rounds outward",
  );
  assert.equal(panel.height, reset.rectangles[0].height);
  assert.equal(
    reset.layers[0].labels[0].y,
    reset.rectangles[0].y + reset.rectangles[0].height / 2,
  );
});

test("board actions stay clear of zoom and only gallery viewers have Remix", () => {
  for (const [mode, actions] of [
    ["view", ["home", "new", "duplicate", "forget"]],
    ["edit", ["home", "new", "duplicate", "view", "edit", "agent", "forget"]],
    ["gallery", ["home", "new", "remix"]],
  ]) {
    for (const width of [280, 316, 320, 350, 375, 1280]) {
      const { toolbar } = layoutBoardToolbar(width, 640, mode);
      assert.deepEqual(
        toolbar.buttons.map((button) => button.action),
        actions,
      );
      const zoom = layoutZoomToolbar(width, 640).panel;
      const { panel } = toolbar;
      assert.ok(
        panel.x + panel.width <= zoom.x || panel.y + panel.height <= zoom.y,
      );
      for (const button of toolbar.buttons) {
        assert.equal(button.width, toolbar.buttons[0].width);
        assert.equal(
          pickActionToolbarButton(toolbar, {
            x: button.x + button.width / 2,
            y: button.y + button.height / 2,
          })?.action,
          button.action,
        );
      }
    }
  }
});
