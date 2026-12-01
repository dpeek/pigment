import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutIconEditor, iconPointToScreen, draggedIconPoint } from '../src/screens/icon-editor-layout.ts';
import { APP_DOCK_WIDTH } from '../src/app-layout.ts';

test('fixed icon artboards fit beside the dock with space for controls and point handles', () => {
  const viewBox = { x: -3, y: 4, width: 24, height: 24 };
  for (const [width, height] of [[320, 568], [704, 805], [1280, 720], [1920, 1080]]) {
    const current = layoutIconEditor(width, height, viewBox);
    assert.equal(current.viewport.x, APP_DOCK_WIDTH);
    assert.ok(current.scale > 0 && current.scale <= 20);
    assert.equal(current.artboard.width, current.artboard.height);
    assert.ok(current.artboard.x >= current.body.x);
    assert.ok(current.artboard.x + current.artboard.width <= width);
    assert.ok(current.artboard.y >= current.header.y + current.header.height);
    assert.ok(current.artboard.y + current.artboard.height <= current.toolbar.panel.y - 12);
    assert.equal(current.artboard.x + current.artboard.width / 2, current.body.x + current.body.width / 2);
    for (const button of current.toolbar.buttons) {
      assert.ok(button.x >= APP_DOCK_WIDTH);
      assert.ok(button.x + button.width <= width);
      assert.ok(button.y >= current.body.y + current.body.height);
      assert.ok(button.y + button.height <= height);
    }
    assert.ok(current.back.y + current.back.height <= current.body.y);
    const { bounds, icon, label } = current.previewTile;
    assert.equal(bounds.x + bounds.width, width - 16);
    assert.equal(bounds.y, 16);
    assert.equal(bounds.width, 160);
    assert.equal(bounds.height, 112);
    assert.ok(current.back.x + current.back.width + 12 <= bounds.x);
    assert.ok(bounds.y + bounds.height + 12 <= current.body.y);
    const appearance = current.appearance;
    assert.equal(appearance.x, bounds.x);
    assert.equal(appearance.y, bounds.y + bounds.height + 8);
    assert.ok(appearance.y + appearance.height <= current.toolbar.panel.y - 12);
    assert.ok(current.body.x + current.body.width <= appearance.x - 12
      || current.body.y >= appearance.y + appearance.height + 12,
    'appearance controls cannot cover the artboard or its point hit areas');
    assert.equal(icon.width, 32);
    assert.equal(icon.height, 32);
    assert.equal(icon.x + icon.width / 2, bounds.x + bounds.width / 2);
    assert.equal(icon.y, bounds.y + 22);
    assert.equal(label.x, bounds.x + 8);
    assert.equal(label.y, bounds.y + 70);
    assert.equal(label.width, bounds.width - 16);
    assert.equal(label.height, 20);
    assert.equal(current.toolbar.panel.x + current.toolbar.panel.width / 2,
      APP_DOCK_WIDTH + (width - APP_DOCK_WIDTH) / 2);
    assert.deepEqual(iconPointToScreen({ x: viewBox.x, y: viewBox.y }, viewBox, current.artboard),
      { x: current.artboard.x, y: current.artboard.y });
    assert.deepEqual(iconPointToScreen({ x: viewBox.x + 12, y: viewBox.y + 12 }, viewBox, current.artboard),
      { x: current.artboard.x + current.artboard.width / 2, y: current.artboard.y + current.artboard.height / 2 });
  }
  for (const [width, height] of [[0, 0], [12, 20], [100, 80], [NaN, Infinity]]) {
    const current = layoutIconEditor(width, height, viewBox);
    for (const bounds of [current.back, current.artboard, current.previewTile.bounds,
      current.previewTile.icon, current.previewTile.label]) {
      assert.ok(Object.values(bounds).every(Number.isFinite));
      assert.ok(bounds.width >= 0 && bounds.height >= 0);
    }
  }
});

test('dragging preserves pointer grab offset and snaps in icon units independently of fitted scale', () => {
  const original = { x: 3.25, y: 6.8 };
  const start = { x: 150.5, y: 200 };
  for (const scale of [5, 12.5, 20]) {
    const current = { x: start.x + 1.4 * scale, y: start.y - 2.1 * scale };
    assert.deepEqual(draggedIconPoint(original, start, current, scale, true), { x: 5, y: 5 });
    const unsnapped = draggedIconPoint(original, start, current, scale, false);
    assert.ok(Math.abs(unsnapped.x - 4.65) < 1e-10);
    assert.ok(Math.abs(unsnapped.y - 4.7) < 1e-10);
  }
  assert.equal(draggedIconPoint(original, start, { x: 200, y: 300 }, 0, true), original);
});

test('contextual handle modes share a fitted toolbar without moving the artboard', () => {
  const viewBox = { x: 0, y: 0, width: 24, height: 24 };
  for (const [width, height] of [[320, 568], [704, 805], [1280, 720]]) {
    const normal = layoutIconEditor(width, height, viewBox);
    const modes = layoutIconEditor(width, height, viewBox, true);
    assert.deepEqual(modes.artboard, normal.artboard);
    assert.deepEqual(modes.toolbar.buttons.map((button) => button.action), [
      'select', 'pen', 'handles-free', 'handles-aligned', 'handles-mirrored', 'delete', 'undo', 'redo', 'reset', 'snap',
    ]);
    let end = APP_DOCK_WIDTH;
    for (const button of modes.toolbar.buttons) {
      assert.ok(button.x >= end);
      assert.ok(button.x + button.width <= width);
      assert.ok(button.width > 0 && button.height > 0);
      end = button.x + button.width;
    }
  }
});
