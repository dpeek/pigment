import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';
import { restoreTheme, snapshotTheme, updateThemeColor } from '../src/theme.ts';
import { createKeyboardShortcut } from '../src/ui/keyboard-shortcut.ts';
import { renderPanel } from '../src/ui/panel.ts';

register('./raster-test-loader.mjs', import.meta.url);
const { renderListRow } = await import('../src/ui/list-row.ts');

test('existing component drawings and shortcut instances follow theme edits and restoration', () => {
  const original = snapshotTheme();
  const bounds = { x: 0, y: 0, width: 120, height: 32 };
  const panel = renderPanel('panel', bounds, 'Properties');
  const badge = createKeyboardShortcut('V', () => 8);
  const before = badge.render(0, 0, 'shortcut');
  const text = { r: 0.2, g: 0.7, b: 0.4, a: 0.5 };
  const surface = { r: 0.4, g: 0.2, b: 0.8, a: 0.75 };
  try {
    updateThemeColor('text', text);
    updateThemeColor('surface', surface);
    updateThemeColor('hover', surface);
    assert.deepEqual(panel.rectangles[0].fill.color, surface);
    assert.deepEqual(before.labels[0].color, text);
    assert.deepEqual(badge.render(0, 0, 'shortcut').rectangles[0].fill.color, surface);

    const disabled = renderListRow('row', bounds, 'Disabled', {
      selected: false, hovered: false, pressed: false, focused: false, disabled: true,
    });
    assert.deepEqual(disabled.labels[0].color, { ...text, a: 0.2 });
    assert.deepEqual(snapshotTheme().text, text, 'disabled styling must not mutate the token');
  } finally {
    restoreTheme(original);
  }
  assert.deepEqual(panel.rectangles[0].fill.color, original.surface);
  assert.deepEqual(badge.render(0, 0, 'shortcut').labels[0].color, original.text);
});
