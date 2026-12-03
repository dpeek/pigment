import assert from 'node:assert/strict';
import test from 'node:test';
import { containsPoint, layoutToolbar, pickToolbarButton, toolbarTooltip } from '../src/editor/toolbar-layout.ts';
import { renderTooltip } from '../src/ui/tooltip.ts';
import { APP_DOCK_WIDTH, appWorkspaceBounds, layoutComponentWorkspace } from '../src/app-layout.ts';
import { layoutThemeToolbar } from '../src/ui/theme-toolbar-layout.ts';
import { resetMetrics, updateMetric } from '../src/ui/metrics.ts';
import { resetTypography, updateTypography } from '../src/ui/typography.ts';

test('theme actions stay centered inside the preview beside or above the inspector', (t) => {
  t.after(resetTypography);
  t.after(resetMetrics);
  for (const baseSize of [14, 28]) {
    updateTypography({ baseSize });
    for (const [width, height] of [[1440, 850], [500, 320], [390, 720], [390, 170], [40, 0]]) {
      const { preview } = layoutComponentWorkspace(width, height);
      const { panel, buttons } = layoutThemeToolbar(width, height);
      assert.deepEqual(buttons.map(button => button.action), ['undo', 'redo', 'reset']);
      assert.equal(panel.x + panel.width / 2, preview.x + preview.width / 2);
      assert.ok(panel.x >= preview.x && panel.x + panel.width <= preview.x + preview.width);
      assert.ok(panel.y >= preview.y + preview.height * 0.6 - 1e-9);
      assert.ok(panel.y + panel.height <= preview.y + preview.height + 1e-9);
      for (const button of buttons) {
        assert.ok(button.x >= panel.x && button.x + button.width <= panel.x + panel.width + 1e-9);
        assert.ok(button.y >= panel.y && button.y + button.height <= panel.y + panel.height + 1e-9);
        assert.equal(button.width, button.height);
      }
    }
  }
  const previous = layoutThemeToolbar(1440, 850);
  updateMetric('toolbarGap', 12);
  const current = layoutThemeToolbar(1440, 850);
  assert.equal(current.panel.width - previous.panel.width, 16);
});

test('toolbar stays in one nonoverlapping row across narrow and wide viewports', () => {
  for (const width of [420, 515, 620, 675, 720, 1280]) {
    for (const hasSelection of [false, true]) {
      const { panel, buttons, iconSize } = layoutToolbar(width, 720, hasSelection);
      const workspace = appWorkspaceBounds(width, 720);
      assert.equal(buttons.length, hasSelection ? 11 : 7);
      assert.equal(panel.x + panel.width / 2, workspace.x + workspace.width / 2);
      assert.ok(panel.x + panel.width <= workspace.x + workspace.width);
      assert.ok(panel.x >= APP_DOCK_WIDTH);
      assert.equal(panel.y + panel.height, 720 - (workspace.width <= 420 ? 8 : 16));
      assert.ok(panel.width <= (hasSelection ? 418 : 266));
      for (let i = 0; i < buttons.length; i++) {
        const button = buttons[i];
        assert.ok(button.width > 0);
        assert.equal(button.width, button.height);
        assert.ok(iconSize < button.width);
        if (workspace.width >= (hasSelection ? 434 : 282)) {
          assert.equal(button.width, 32);
          assert.equal(iconSize, 16);
        }
        assert.equal(button.y, buttons[0].y);
        assert.ok(button.x >= panel.x);
        assert.ok(button.x + button.width <= panel.x + panel.width + 1e-9);
        if (i > 0) assert.ok(button.x >= buttons[i - 1].x + buttons[i - 1].width);
        assert.ok(Math.abs(button.y + button.cornerRadius - panel.y - panel.cornerRadius) < 1e-9);
      }
      const first = buttons[0];
      const last = buttons.at(-1);
      assert.ok(Math.abs(first.x + first.cornerRadius - panel.x - panel.cornerRadius) < 1e-9);
      assert.ok(Math.abs(last.x + last.width - last.cornerRadius - panel.x - panel.width + panel.cornerRadius) < 1e-9);
    }
  }
});

test('toolbar squares and icons follow the live label scale and shrink together under width constraints', (t) => {
  t.after(resetTypography);
  for (const [baseSize, interval, iconSize, buttonSize] of [
    [14, 'standard', 16, 32], [14, 'subtle', 17, 35], [28, 'standard', 33, 67],
  ]) {
    updateTypography({ baseSize, interval });
    const wide = layoutToolbar(1280, 720, true);
    assert.equal(wide.iconSize, iconSize);
    assert.ok(wide.buttons.every((button) => button.width === buttonSize && button.height === buttonSize));

    const narrow = layoutToolbar(515, 720, true);
    assert.ok(narrow.iconSize > 0 && narrow.iconSize < iconSize);
    for (const button of narrow.buttons) {
      assert.equal(button.width, button.height);
      assert.ok(Math.abs(narrow.iconSize / button.height - iconSize / buttonSize) < 1e-9);
      assert.equal(pickToolbarButton(narrow, { x: button.x + button.width / 2, y: button.y + button.height / 2 }), button);
    }
  }
});

test('tooltips stay above the toolbar and within both viewport edges', () => {
  for (const width of [180, 320, 515, 1280]) {
    for (const hasSelection of [false, true]) {
      const layout = layoutToolbar(width, 720, hasSelection);
      for (const button of layout.buttons) {
        const anchor = { ...button, y: layout.panel.y, height: layout.panel.height };
        const tooltip = renderTooltip({ anchor, label: button.label }, width, 720, () => 142.5, 8.5).rectangles[0];
        assert.ok(tooltip.x >= APP_DOCK_WIDTH + 8);
        assert.ok(tooltip.x + tooltip.width <= width - 8);
        assert.ok(tooltip.y + tooltip.height <= layout.panel.y);
        assert.equal(tooltip.width, Math.min(159, width - APP_DOCK_WIDTH - 16));
        assert.equal(pickToolbarButton(layout, { x: tooltip.x + tooltip.width / 2, y: tooltip.y + 10 }), undefined);
      }
    }
  }
});

test('toolbar hit regions match button rectangles and gaps block only the panel', () => {
  for (const hasSelection of [false, true]) {
    const layout = layoutToolbar(1280, 720, hasSelection);
    for (const button of layout.buttons) {
      assert.equal(pickToolbarButton(layout, { x: button.x + button.width / 2, y: button.y + button.height / 2 })?.action, button.action);
    }
    const first = layout.buttons[0];
    const gap = { x: first.x + first.width + 2, y: first.y + first.height / 2 };
    assert.equal(containsPoint(layout.panel, gap), true);
    assert.equal(pickToolbarButton(layout, gap), undefined);
    assert.equal(containsPoint(layout.panel, { x: 30, y: 100 }), false);
  }
});

test('selection actions disappear from layout and hit testing when selection clears', () => {
  const selected = layoutToolbar(1280, 720, true);
  const empty = layoutToolbar(1280, 720, false);
  assert.deepEqual(selected.buttons.map((button) => button.action), ['select', 'rectangle', 'text', 'icon', 'frameSelection', 'unframeSelection', 'duplicate', 'delete', 'undo', 'redo', 'reset']);
  assert.deepEqual(empty.buttons.map((button) => button.action), ['select', 'rectangle', 'text', 'icon', 'undo', 'redo', 'reset']);
  for (const button of selected.buttons.filter((button) => ['frameSelection', 'unframeSelection', 'duplicate', 'delete'].includes(button.action))) {
    const point = { x: button.x + button.width / 2, y: button.y + button.height / 2 };
    assert.equal(pickToolbarButton(selected, point)?.action, button.action);
    assert.ok(!['frameSelection', 'unframeSelection', 'duplicate', 'delete'].includes(pickToolbarButton(empty, point)?.action));
  }
});

test('measured toolbar groups preserve their natural sizes, spacing and nested radii', () => {
  for (const [selected, width, offsets] of [
    [false, 266, [7, 43, 79, 115, 155, 191, 227]],
    [true, 418, [7, 43, 79, 115, 159, 195, 231, 267, 307, 343, 379]],
  ]) {
    const result = layoutToolbar(1280, 720, selected);
    assert.deepEqual(result.panel, { x: APP_DOCK_WIDTH + (1280 - APP_DOCK_WIDTH - 300 - width) / 2, y: 658, width, height: 46, cornerRadius: 10 });
    assert.deepEqual(result.buttons.map((button) => button.x - result.panel.x), offsets);
    for (const button of result.buttons) {
      assert.equal(button.y, 665);
      assert.equal(button.cornerRadius, 3);
    }
  }
  for (const width of [0, 8, 16, 24, 40, 120, 180, 320, 348, 375]) {
    for (const selected of [false, true]) {
      const result = layoutToolbar(width, 720, selected);
      assert.ok([result.panel, ...result.buttons].every((bounds) =>
        [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)
        && bounds.width >= 0 && bounds.height >= 0));
      assert.ok(result.buttons.at(-1).x + result.buttons.at(-1).width <= result.panel.x + result.panel.width + 1e-9);
    }
  }
});

test('Unframe selection has a distinct icon and platform-specific shortcut tooltip', () => {
  const button = layoutToolbar(1280, 720, true).buttons.find((button) => button.action === 'unframeSelection');
  assert.equal(button.icon, 'unframe');
  assert.deepEqual(toolbarTooltip('unframeSelection', true), { label: 'Unframe selection', shortcut: '⇧⌘G' });
  assert.deepEqual(toolbarTooltip('unframeSelection', false), { label: 'Unframe selection', shortcut: 'Ctrl+Shift+G' });
});

test('tooltip sizing uses the fractional widths of its action and shortcut on a single line', () => {
  const button = layoutToolbar(320, 568, true).buttons[0];
  const measure = (text) => text === 'V' ? 16 : 43.25;
  const drawing = renderTooltip({ anchor: button, label: 'Select', shortcut: 'V' }, 320, 568, measure, 8.5);
  const [panel] = drawing.rectangles;
  const [label, shortcut] = drawing.layers[0].labels;
  assert.equal(panel.width, Math.ceil(8 + 43.25 + 6 + 16 + 8));
  assert.equal(panel.x, APP_DOCK_WIDTH + 8);
  assert.equal(label.x, panel.x + 8);
  assert.equal(shortcut.x, label.x + 43.25 + 6);
  assert.equal(label.y, shortcut.y);
  const reset = renderTooltip({ anchor: button, label: 'Reset' }, 320, 568, measure, 8.5);
  assert.equal(reset.rectangles[0].width, 60);
  assert.equal(reset.rectangles[0].height, 21, 'cap height plus vertical padding rounds outward');
  assert.equal(panel.height, reset.rectangles[0].height);
  assert.equal(reset.layers[0].labels[0].y, reset.rectangles[0].y + reset.rectangles[0].height / 2);
});
