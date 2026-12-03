import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';
import { createMotion } from '../src/core/motion.ts';
import { themeColor } from '../src/theme.ts';
import { transformPoint } from '../src/core/geometry.ts';
import { resetMetrics, updateMetric } from '../src/ui/metrics.ts';
import { inspectorLabelStyle, resetTypography, updateTypography } from '../src/ui/typography.ts';

register(new URL('./raster-test-loader.mjs', import.meta.url));
const { createAccordion, accordionHeaderHeight } = await import('../src/ui/accordion.ts');

class ElementStub extends EventTarget {
  constructor(tagName) {
    super(); this.tagName = tagName; this.style = {}; this.attributes = new Map(); this.children = [];
  }
  setAttribute(name, value) { this.attributes.set(name, value); }
  append(...children) { for (const child of children) { this.children.push(child); child.parent = this; } }
  contains(element) { return this === element || this.children.some((child) => child.contains(element)); }
  matches() { return false; }
  focus() { document.activeElement = this; }
  remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); }
}

function stubDocument(t) {
  const previous = new Map(['document', 'OffscreenCanvas'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  globalThis.document = { createElement: (tag) => new ElementStub(tag), activeElement: null };
  globalThis.OffscreenCanvas = class { getContext() { return { measureText(text) { return { width: text.length * 7 }; } }; } };
  t.after(() => {
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
    }
  });
}

test('a disclosure controls its own section, restores focus on collapse and retains its state while hidden', (t) => {
  stubDocument(t);
  const parent = document.createElement('div'), changes = [];
  const section = createAccordion(parent, { id: 'spacing', label: 'Spacing', initiallyExpanded: true, onChange: (open) => changes.push(open) });
  const input = document.createElement('input');
  section.content.append(input);
  const bounds = { x: 20, y: 40, width: 180, height: 32 };
  section.update(bounds, { ...bounds, y: 100 });
  assert.equal(section.trigger.tagName, 'button');
  assert.equal(section.trigger.attributes.get('aria-controls'), section.content.id);
  assert.equal(section.content.attributes.get('aria-labelledby'), section.trigger.id);
  assert.equal(section.trigger.style.top, '100px');
  assert.equal(section.content.hidden, false);
  input.focus();
  section.setExpanded(false);
  assert.equal(document.activeElement, section.trigger);
  assert.equal(section.content.hidden, true);
  assert.equal(section.trigger.attributes.get('aria-expanded'), 'false');
  section.trigger.dispatchEvent(new Event('click'));
  section.update(undefined);
  assert.ok(section.expanded && section.content.hidden);
  section.update(bounds);
  assert.equal(section.content.hidden, false);
  assert.deepEqual(changes, [false, true]);
  section.destroy();
  assert.deepEqual(parent.children, []);
});

test('the chevron turns around its center, reverses from its displayed angle and honors reduced motion', (t) => {
  stubDocument(t);
  let now = 0;
  const motion = createMotion(() => {}, () => now);
  const section = createAccordion(document.createElement('div'), { id: 'sample', label: 'Sample', motion });
  section.update({ x: 20, y: 40, width: 16, height: 32 });
  const icon = () => section.layer.icons[0];
  const closed = icon().transform;
  section.trigger.dispatchEvent(new Event('click'));
  assert.equal(section.trigger.attributes.get('aria-expanded'), 'true');
  assert.equal(section.content.hidden, false);
  assert.deepEqual(icon().transform, closed);
  assert.equal(section.expansion, 0);

  motion.sample(now = 60);
  const intermediate = icon();
  const fraction = section.expansion;
  assert.ok(fraction > 0 && fraction < 1);
  assert.ok(Math.abs(intermediate.transform.b - Math.sin((fraction - 1) * Math.PI / 2)) < 1e-10);
  assert.ok(intermediate.transform.b > closed.b && intermediate.transform.b < 0);
  const center = { x: intermediate.x + intermediate.width / 2, y: intermediate.y + intermediate.height / 2 };
  const point = transformPoint(intermediate.transform, center);
  assert.ok(Math.hypot(point.x - center.x, point.y - center.y) < 1e-10);
  section.setExpanded(false);
  assert.equal(section.content.hidden, true);
  assert.equal(section.expansion, fraction);
  assert.deepEqual(icon().transform, intermediate.transform);
  motion.sample(now = 80);
  assert.ok(icon().transform.b < intermediate.transform.b);

  motion.setReducedMotion(true);
  assert.equal(section.expansion, 0);
  assert.deepEqual(icon().transform, closed);
  section.setExpanded(true);
  assert.equal(icon().transform, undefined);
  section.destroy();
});

test('hidden, clipped and destroyed disclosures release active motion', (t) => {
  stubDocument(t);
  let requests = 0;
  const motion = createMotion(() => requests++, () => 0);
  const bounds = { x: 20, y: 40, width: 16, height: 32 };
  const section = createAccordion(document.createElement('div'), { id: 'sample', label: 'Sample', motion });
  function expectIdle() {
    requests = 0;
    motion.sample(50);
    assert.equal(requests, 0);
  }
  section.update(bounds);
  section.setExpanded(true);
  section.update(undefined);
  expectIdle();
  section.update(bounds);
  assert.equal(section.layer.icons[0].transform, undefined);

  section.setExpanded(false);
  section.update(bounds, bounds, { ...bounds, y: 0 });
  expectIdle();
  assert.equal(section.trigger.parent.hidden, false);

  section.update(bounds);
  section.setExpanded(true);
  section.destroy();
  expectIdle();
});

test('a header above the viewport can move visible content, and focusing the body finishes the reveal', (t) => {
  stubDocument(t);
  let requests = 0;
  const motion = createMotion(() => requests++, () => 0);
  const section = createAccordion(document.createElement('div'), { id: 'sample', label: 'Sample', motion });
  const bounds = { x: 0, y: 0, width: 100, height: 32 };
  section.update(bounds);
  section.setExpanded(true);
  section.update(bounds, bounds, { ...bounds, y: 80 });
  motion.sample(35);
  assert.ok(section.expansion > 0 && section.expansion < 1);
  section.content.dispatchEvent(new Event('focus'));
  assert.equal(section.expansion, 1);
  const afterFocus = requests;
  motion.sample(60);
  assert.equal(requests, afterFocus);
  section.destroy();
});

test('header hover and presses animate independently of the expanded panel while focus is immediate', (t) => {
  stubDocument(t);
  let now = 0, requests = 0;
  const motion = createMotion(() => requests++, () => now);
  const section = createAccordion(document.createElement('div'), { id: 'sample', label: 'Sample', motion });
  const bounds = { x: 0, y: 0, width: 180, height: 32 };
  const panel = { ...bounds, height: 160 };
  section.update(bounds, bounds, undefined, panel);
  const rect = () => {
    const layer = section.layer;
    assert.deepEqual(layer.rectangles[0].fill.color, themeColor('surface'));
    assert.equal(layer.rectangles[0].height, panel.height);
    const header = layer.rectangles.find((rect) => rect.id === 'sample-header');
    assert.deepEqual({ x: header.x, y: header.y, width: header.width, height: header.height }, bounds);
    return header;
  };
  const states = new Set();
  section.trigger.matches = (selector) => states.has(selector);
  assert.equal(rect().fill.color.a, 0);
  states.add(':hover');
  rect();
  motion.sample(now = 50);
  const hover = rect().fill.color;
  assert.notDeepEqual(hover, themeColor('hover'));
  assert.notDeepEqual(hover, themeColor('surface'));
  states.add(':active');
  states.add(':focus-visible');
  assert.deepEqual(rect().fill.color, hover);
  assert.ok(section.layer.rectangles.find((rect) => rect.id === 'sample-focus').stroke);
  motion.sample(now += 60);
  assert.deepEqual(rect().fill.color, themeColor('pressed'));
  states.clear();
  rect();
  motion.sample(now += 110);
  assert.equal(rect().fill.color.a, 0);
  states.add(':hover');
  rect();
  section.update(bounds, bounds, { ...bounds, y: 200 });
  const afterClip = requests;
  motion.sample(now += 30);
  assert.equal(requests, afterClip);
  section.destroy();
});

test('one rounded surface follows the displayed body while trigger hit areas and focus stay on the header', (t) => {
  stubDocument(t);
  let now = 0;
  const motion = createMotion(() => {}, () => now);
  const section = createAccordion(document.createElement('div'), {
    id: 'section-trigger', surfaceId: 'section-panel', label: 'Section', shadow: 'panel', motion,
  });
  const header = { x: 20, y: 40, width: 180, height: 32 };
  const native = { ...header, x: 0, y: 100 };
  const update = () => section.update(header, native, undefined, { ...header, height: header.height + section.expansion * 90 });
  const surface = () => section.layer.rectangles.find((rect) => rect.id === 'section-panel');
  update();
  assert.equal(surface().height, header.height);
  assert.equal(surface().cornerRadius, 10);
  assert.equal(surface().shadow, 'panel');
  assert.deepEqual(surface().fill.color, themeColor('surface'));
  const labelY = section.layer.labels[0].y;
  section.setExpanded(true);
  motion.sample(now = 60);
  update();
  const intermediate = surface();
  assert.ok(intermediate.height > header.height && intermediate.height < header.height + 90);
  assert.equal(section.trigger.style.top, '100px');
  assert.equal(section.trigger.style.height, '32px');
  assert.equal(section.layer.labels[0].y, labelY);
  section.trigger.matches = (selector) => selector === ':focus-visible';
  const headerRect = section.layer.rectangles.find((rect) => rect.id === 'section-trigger-header');
  assert.deepEqual({ x: headerRect.x, y: headerRect.y, width: headerRect.width, height: headerRect.height }, header);
  assert.equal(headerRect.fill.color.a, 0, 'idle headers leave the shared background visible');
  assert.equal(headerRect.shadow, undefined);
  const focus = section.layer.rectangles.find((rect) => rect.id === 'section-trigger-focus');
  assert.deepEqual({ x: focus.x, y: focus.y, width: focus.width, height: focus.height }, header);
  assert.equal(focus.fill, undefined);
  section.setExpanded(false);
  update();
  assert.equal(surface().height, intermediate.height);
  motion.sample(now += 140);
  update();
  assert.equal(surface().height, header.height);
  section.update({ ...header, width: 12 });
  assert.equal(surface().cornerRadius, 6);
  section.update(undefined);
  assert.deepEqual(section.layer, { rectangles: [], labels: [], icons: [] });
  section.destroy();
});

test('disclosure headers use the active label size and share the vertical control padding', (t) => {
  t.after(() => { resetMetrics(); resetTypography(); });
  assert.equal(accordionHeaderHeight(), 32);
  updateTypography({ baseSize: 28 });
  updateMetric('controlPaddingYEm', 1);
  assert.equal(accordionHeaderHeight(), 33 + 2 * 25);
  assert.equal(accordionHeaderHeight(inspectorLabelStyle), 16 + 2 * 12);
});
