import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';
import { restoreTheme, snapshotTheme, themeColor, updateThemeColor } from '../src/theme.ts';
import { snapshotMetrics, restoreMetrics, updateMetric } from '../src/ui/metrics.ts';

register(new URL('./raster-test-loader.mjs', import.meta.url));
const { BUTTON_FONT, renderButton } = await import('../src/ui/button.ts');
const { iconCatalog, updateIconGraphic } = await import('../src/icons/index.ts');

const bounds = { x: 10, y: 20, width: 120, height: 32 };
const props = { id: 'button', bounds, icon: 'rectangle' };

test('button states share theme colors with explicit precedence and disabled interaction', () => {
  const fill = (state) => renderButton(props, state).rectangles[0].fill.color;
  assert.equal(fill({}), themeColor('surface'));
  assert.equal(fill({ hovered: true }), themeColor('hover'));
  assert.equal(fill({ hovered: true, pressed: true }), themeColor('pressed'));
  assert.equal(fill({ hovered: true, pressed: true, selected: true }), themeColor('accent'));
  assert.equal(fill({ hovered: true, pressed: true, disabled: true }), themeColor('surface'));
  assert.equal(fill({ selected: true, disabled: true }), themeColor('accent'));
  const focused = renderButton(props, { focused: true, selected: true });
  assert.equal(focused.rectangles[0].stroke.paint.color, themeColor('text'));
  const disabled = renderButton(props, { disabled: true, focused: true });
  assert.equal(disabled.rectangles[0].stroke, undefined);
  assert.equal(disabled.icons[0].color.a, themeColor('text').a * 0.4);
});

test('icon, text and combined content center using supplied measurements and fit small bounds', () => {
  const icon = renderButton(props).icons[0];
  assert.equal(icon.x + icon.width / 2, bounds.x + bounds.width / 2);
  assert.equal(icon.y + icon.height / 2, bounds.y + bounds.height / 2);
  const text = renderButton({ id: 'text', bounds, text: 'Select' }).labels[0];
  assert.equal(text.font, BUTTON_FONT);
  assert.equal(text.x, bounds.x + bounds.width / 2);
  assert.equal(text.y, icon.y + icon.height / 2);
  const combined = { ...props, text: 'Select', textWidth: 36 };
  const drawing = renderButton(combined);
  const left = drawing.icons[0].x;
  const right = drawing.labels[0].x + 36 / 2;
  assert.equal((left + right) / 2, bounds.x + bounds.width / 2);
  assert.equal(drawing.labels[0].x - 36 / 2 - left - drawing.icons[0].width, 6);
  const smaller = renderButton({ ...combined, bounds: { ...bounds, width: 24, height: 16 } });
  assert.ok(smaller.icons[0].width < 20);
  assert.ok(smaller.icons[0].x >= bounds.x);
  const fontSize = Number(smaller.labels[0].font.match(/([\d.]+)px/)[1]);
  assert.ok(fontSize < 12);
  const rightEdge = smaller.labels[0].x + 36 * fontSize / 12 / 2;
  assert.ok(rightEdge <= bounds.x + 24 + 1e-9);
  const empty = renderButton({ ...combined, bounds: { ...bounds, width: 0, height: 0 } });
  assert.equal(empty.icons.length, 0);
  assert.equal(empty.labels.length, 0);
});

test('button paints follow live tokens and resolve the latest semantic icon without mutating inputs', () => {
  const original = snapshotTheme();
  const originalGraphic = iconCatalog.rectangle.graphic;
  const immutable = Object.freeze({ ...props, bounds: Object.freeze({ ...bounds }) });
  const state = Object.freeze({ selected: true });
  const before = renderButton(immutable, state);
  try {
    const accent = { r: 0.9, g: 0.1, b: 0.4, a: 0.8 };
    const foreground = { r: 0.3, g: 0.5, b: 0.7, a: 0.5 };
    updateThemeColor('accent', accent);
    updateThemeColor('text', foreground);
    const edited = structuredClone(originalGraphic);
    edited.shapes[0].path[0].to.x += 1;
    updateIconGraphic('rectangle', edited);
    const next = renderButton(immutable, state);
    assert.deepEqual(before.rectangles[0].fill.color, accent);
    assert.deepEqual(next.rectangles[0].fill.color, accent);
    assert.deepEqual(next.icons[0].color, foreground);
    assert.equal(next.icons[0].source.graphic, edited);
    const disabled = renderButton({ ...immutable, text: 'Select', textWidth: 36 }, { disabled: true });
    assert.equal(disabled.icons[0].color.a, 0.2);
    assert.equal(disabled.labels[0].color.a, 0.2);
    assert.deepEqual(themeColor('text'), foreground);
    assert.deepEqual(immutable.bounds, bounds);
    assert.deepEqual(state, { selected: true });
  } finally {
    restoreTheme(original);
    updateIconGraphic('rectangle', originalGraphic);
  }
});

test('fixed-size controls retain readable content when preferred control height changes', () => {
  const original = snapshotMetrics();
  const fixed = { ...props, bounds: { ...bounds, height: 28 }, text: 'Spacing', textWidth: 42, contentScale: 1 };
  try {
    const before = renderButton(fixed);
    for (const height of [40, 48]) {
      updateMetric('controlHeight', height);
      const drawing = renderButton(fixed);
      assert.equal(drawing.labels[0].font, BUTTON_FONT);
      assert.equal(drawing.icons[0].width, before.icons[0].width);
      assert.equal(drawing.labels[0].x, before.labels[0].x);
      assert.notEqual(renderButton({ ...fixed, contentScale: undefined }).labels[0].font, BUTTON_FONT,
        'ordinary controls still scale to their available height');
    }
    updateMetric('inlineIconSize', 24);
    assert.equal(renderButton(fixed).icons[0].width, 24, 'fixed control content still follows the icon metric');
    const tiny = renderButton({ ...fixed, bounds: { ...bounds, width: 12, height: 8 } });
    assert.ok(tiny.icons[0].height <= 8 && tiny.icons[0].width <= 12);
    const empty = renderButton({ ...fixed, bounds: { ...bounds, width: 0, height: 0 } });
    assert.equal(empty.labels.length, 0);
    assert.equal(empty.icons.length, 0);
  } finally { restoreMetrics(original); }
});
