import assert from 'node:assert/strict';
import test from 'node:test';
import { createComponentNavigation } from '../src/screens/component-navigation.ts';
import { createMotion } from '../src/core/motion.ts';
import { restoreTheme, snapshotTheme, themeColor, updateThemeColor } from '../src/theme.ts';
import { inspectorLabelStyle, resolveTextStyle, restoreTypography, snapshotTypography, updateTypography } from '../src/ui/typography.ts';

const destinations = ['Typography', 'Button', 'Select', 'Accordion', 'Numeric Field'];

class ElementStub extends EventTarget {
  children = [];
  attributes = {};
  style = {};
  append(child) { this.children.push(child); child.parent = this; }
  remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  setAttribute(name, value) { this.attributes[name] = value; }
  focus() { if (!this.disabled) document.activeElement = this; }
  matches(selector) { return selector === this.pointerState || (selector === ':focus-visible' && document.activeElement === this); }
}

function setup(t, motion) {
  const saved = { document: globalThis.document, canvas: globalThis.OffscreenCanvas, theme: snapshotTheme(), typography: snapshotTypography() };
  globalThis.document = { createElement: () => new ElementStub() };
  globalThis.OffscreenCanvas = class {
    getContext() {
      return { measureText(text) {
        const size = Number(this.font.match(/([\d.]+)px/)[1]);
        return { width: text.length * size / 2, actualBoundingBoxAscent: size * 0.72 };
      } };
    }
  };
  const surface = new ElementStub();
  const selected = [];
  const navigation = createComponentNavigation(surface, (page) => selected.push(page), motion);
  t.after(() => {
    navigation.destroy();
    assert.equal(surface.children.length, 0);
    restoreTheme(saved.theme); restoreTypography(saved.typography);
    if (saved.document) globalThis.document = saved.document; else delete globalThis.document;
    if (saved.canvas) globalThis.OffscreenCanvas = saved.canvas; else delete globalThis.OffscreenCanvas;
  });
  return { navigation, pane: surface.children[0], selected };
}

test('vertical navigation aligns hit boxes and keyboard focus with the selected page drawing', (t) => {
  const { navigation, pane, selected } = setup(t);
  const bounds = { x: 48, y: 12, width: 180, height: 600 };
  navigation.update(bounds, 'button', true);
  const [typography, button] = pane.children;
  assert.equal(pane.attributes['aria-label'], 'Component catalog');
  assert.equal(button.attributes['aria-current'], 'page');
  assert.equal(typography.textContent, 'Typography');
  const typographyRow = () => navigation.overlay.rectangles.find((rect) => rect.id === 'component-nav-typography');
  const row = typographyRow();
  assert.equal(row.y, bounds.y + 8);
  assert.deepEqual([row.x, row.y, row.width, row.height], [
    parseFloat(pane.style.left) + parseFloat(typography.style.left),
    parseFloat(pane.style.top) + parseFloat(typography.style.top),
    parseFloat(typography.style.width), parseFloat(typography.style.height),
  ]);
  const key = Object.assign(new Event('keydown', { cancelable: true }), { key: 'ArrowUp' });
  button.dispatchEvent(key);
  assert.equal(key.defaultPrevented, true);
  assert.equal(document.activeElement, typography);
  assert.deepEqual(selected, []);
  typography.dispatchEvent(new Event('click'));
  assert.deepEqual(selected, ['typography']);
  navigation.update(bounds, 'typography', true);
  assert.equal(typography.attributes['aria-current'], 'page');
  assert.deepEqual(navigation.overlay.labels.map(({ text }) => text), destinations);
  const [label] = navigation.overlay.labels;
  assert.equal(label.y, row.y + row.height / 2);
  const focused = typographyRow();
  const ring = navigation.overlay.rectangles.find((rect) => rect.id === 'component-nav-typography-focus');
  assert.equal(ring.stroke.paint.color, themeColor('accent'));
  assert.equal(focused.x - (ring.x + ring.stroke.width), 1);
  assert.equal(ring.x + ring.width - ring.stroke.width - (focused.x + focused.width), 1);
  assert.equal(focused.fill.color, themeColor('accent'));
  updateThemeColor('accent', { r: 0, g: 1, b: 0.75, a: 1 });
  assert.equal(typographyRow().fill.color.g, 1);
  assert.equal(ring.stroke.paint.color.g, 1);
  updateTypography({ baseSize: 28 });
  navigation.update(bounds, 'typography', true);
  assert.notEqual(navigation.overlay.labels[0].font, label.font);
  assert.ok(typographyRow().height > row.height);
});

test('compact navigation uses one row and zero-area or inactive panes release their targets', (t) => {
  const { navigation, pane, selected } = setup(t);
  const bounds = { x: 48, y: 0, width: 400, height: 48 };
  navigation.update(bounds, 'button', true, true);
  const [typography, button, , , numericField] = pane.children;
  const rects = navigation.overlay.rectangles.slice(1);
  assert.ok(rects.every(({ y }) => y === rects[0].y));
  for (let i = 1; i < rects.length; i++) assert.ok(rects[i - 1].x + rects[i - 1].width <= rects[i].x);
  assert.ok(rects.at(-1).x + rects.at(-1).width <= bounds.x + bounds.width);
  assert.deepEqual(navigation.overlay.labels.map((label) => label.text), destinations);
  assert.equal(typography.style.top, button.style.top);
  button.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'End' }));
  assert.equal(document.activeElement, numericField);
  numericField.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'ArrowRight' }));
  assert.equal(document.activeElement, numericField);
  numericField.dispatchEvent(new Event('click'));
  navigation.update(bounds, 'numeric-field', true, true);
  assert.equal(numericField.attributes['aria-current'], 'page');
  assert.equal(button.attributes['aria-current'], 'false');
  for (const [size, active] of [[{ ...bounds, width: 0 }, true], [{ ...bounds, height: 0 }, true], [bounds, false]]) {
    navigation.update(size, 'button', active);
    assert.equal(pane.hidden, true);
    assert.equal(typography.disabled, true);
    assert.deepEqual(navigation.overlay.rectangles, []);
    typography.dispatchEvent(new Event('click'));
  }
  assert.deepEqual(selected, ['numeric-field']);
});

test('navigation hover and press animate while focus and current page take effect immediately', (t) => {
  let now = 0, requests = 0;
  const motion = createMotion(() => requests++, () => now);
  const { navigation, pane } = setup(t, motion);
  const bounds = { x: 48, y: 0, width: 180, height: 480 };
  navigation.update(bounds, 'button', true);
  const [button] = pane.children;
  const rect = () => navigation.overlay.rectangles.find((row) => row.id === 'component-nav-typography');
  assert.deepEqual(rect().fill.color, themeColor('surface'));
  button.pointerState = ':hover';
  button.focus();
  assert.deepEqual(rect().fill.color, themeColor('surface'));
  assert.ok(navigation.overlay.rectangles.some((row) => row.id === 'component-nav-typography-focus'));
  motion.sample(now = 40);
  const partial = rect().fill.color;
  assert.ok(partial.r > themeColor('surface').r && partial.r < themeColor('hover').r);
  button.pointerState = ':active';
  assert.deepEqual(rect().fill.color, partial);
  motion.sample(now = 100);
  assert.deepEqual(rect().fill.color, themeColor('pressed'));
  navigation.update(bounds, 'typography', true);
  assert.deepEqual(rect().fill.color, themeColor('accent'));
  navigation.update(bounds, 'button', true);
  button.pointerState = ':hover';
  assert.deepEqual(rect().fill.color, themeColor('hover'));
  button.pointerState = ':active';
  assert.deepEqual(rect().fill.color, themeColor('hover'));
  navigation.update(bounds, 'button', false);
  const before = requests;
  motion.sample(now = 110);
  assert.equal(requests, before);
});

test('all compact destinations stay readable with the largest theme size in a narrow pane', (t) => {
  const { navigation, pane } = setup(t);
  const bounds = { x: 48, y: 0, width: 212, height: 80 };
  updateTypography({ baseSize: 28 });
  navigation.update(bounds, 'button', true, true);
  assert.deepEqual(navigation.overlay.labels.map(({ text, font }) => [text, font]),
    destinations.map((label) => [label, inspectorLabelStyle.font]));
  const numericField = pane.children.at(-1);
  const directlyAbove = pane.children.find((button) => button.style.left === numericField.style.left
    && parseFloat(button.style.top) < parseFloat(numericField.style.top));
  assert.ok(directlyAbove);
  directlyAbove.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'ArrowDown' }));
  assert.equal(document.activeElement, numericField);
  navigation.update({ ...bounds, width: 800 }, 'button', true, true);
  assert.ok(navigation.overlay.labels.every(({ font }) => font === resolveTextStyle('body').font));
  navigation.update({ ...bounds, width: 70 }, 'button', true, true);
  assert.ok(navigation.overlay.labels.every(({ text }) => text.endsWith('…')));
});
