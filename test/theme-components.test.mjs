import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';
import { restoreTheme, snapshotTheme, themeColor, updateThemeColor } from '../src/theme.ts';
import { renderTooltip } from '../src/ui/tooltip.ts';
import { renderPanel } from '../src/ui/panel.ts';
import { resolveTextStyle, restoreTypography, snapshotTypography, updateTypography } from '../src/ui/typography.ts';

register('./raster-test-loader.mjs', import.meta.url);
const { renderListRow } = await import('../src/ui/list-row.ts');

globalThis.OffscreenCanvas = class {
  getContext() {
    return { measureText(text) {
      const size = Number(this.font.match(/([\d.]+)px/)[1]);
      return { width: text.length * size / 2, actualBoundingBoxAscent: size * 0.7 };
    } };
  }
};

test('a focused selected layer separates its accent ring from its accent fill', () => {
  const bounds = { x: 8, y: 10, width: 120, height: 32 };
  const state = { selected: true, hovered: false, pressed: false, focused: true, disabled: false };
  const [row, gap] = renderListRow({ id: 'row', bounds, label: 'Layer' }, state).rectangles;
  assert.equal(row.fill.color, themeColor('accent'));
  assert.equal(row.stroke.paint.color, themeColor('accent'));
  assert.equal(gap.stroke.paint.color, themeColor('surface'));
  assert.equal(gap.x - row.x, row.stroke.width);
  const [unfocused, ...extra] = renderListRow({ id: 'row', bounds, label: 'Layer' }, { ...state, focused: false }).rectangles;
  assert.equal(unfocused.stroke, undefined);
  assert.equal(extra.length, 0);
});

test('headings, layer names, and inline tooltip text use their assigned families', () => {
  const original = snapshotTypography();
  const bounds = { x: 0, y: 0, width: 100, height: 32 };
  try {
    updateTypography({ bodyFamily: 'system-sans', headingFamily: 'katagami-serif', monoFamily: 'system-mono' });
    const panel = renderPanel('panel', bounds, 'Properties');
    const row = renderListRow({ id: 'row', bounds, label: 'Background' }, {
      selected: false, hovered: false, pressed: false, focused: false, disabled: false,
    });
    const tip = renderTooltip({ anchor: bounds, label: 'Undo', shortcut: '⌘Z' }, 320, 120, () => 14, 8.5);
    assert.match(panel.labels[0].font, /"Pigment Serif"/);
    assert.equal(row.labels[0].font, resolveTextStyle('label').font);
    assert.match(row.labels[0].font, /system-ui, sans-serif/);
    const [label, shortcut] = tip.layers[0].labels;
    assert.equal(label.font, '12px system-ui, sans-serif');
    assert.equal(shortcut.font, label.font);
  } finally {
    restoreTypography(original);
  }
});

test('component drawings and tooltip text follow theme edits and restoration', () => {
  const original = snapshotTheme();
  const bounds = { x: 0, y: 0, width: 120, height: 32 };
  const panel = renderPanel('panel', bounds, 'Properties');
  const tip = renderTooltip({ anchor: bounds, label: 'Select', shortcut: 'V' }, 320, 120, () => 8, 8.5);
  const [label, shortcut] = tip.layers[0].labels;
  const text = { r: 0.2, g: 0.7, b: 0.4, a: 0.5 };
  const surface = { r: 0.4, g: 0.2, b: 0.8, a: 0.75 };
  const muted = { ...text, a: 0.3 };
  try {
    updateThemeColor('text', text);
    updateThemeColor('surface', surface);
    updateThemeColor('text-muted', muted);
    assert.deepEqual(panel.rectangles[0].fill.color, surface);
    assert.deepEqual(label.color, text);
    assert.deepEqual(shortcut.color, muted);

    const disabled = renderListRow({ id: 'row', bounds, label: 'Disabled' }, {
      selected: false, hovered: false, pressed: false, focused: false, disabled: true,
    });
    assert.deepEqual(disabled.labels[0].color, { ...text, a: 0.2 });
    assert.deepEqual(snapshotTheme().text, text, 'disabled styling must not mutate the token');
  } finally {
    restoreTheme(original);
  }
  assert.deepEqual(panel.rectangles[0].fill.color, original.surface);
  assert.deepEqual(label.color, original.text);
  assert.deepEqual(shortcut.color, original['text-muted']);
});
