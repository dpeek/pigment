import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { setMaxListeners } from 'node:events';
register(new URL('./raster-test-loader.mjs', import.meta.url));
const { createThemePanel } = await import('../src/ui/theme-panel.ts');
const { snapshotTheme, restoreTheme, resetTheme, themeColor } = await import('../src/theme.ts');
const { snapshotMetrics, restoreMetrics, resetMetrics, uiMetrics } = await import('../src/ui/metrics.ts');

class ElementStub extends EventTarget {
  constructor(tagName = 'section') {
    super(); this.tagName = tagName; this.style = { setProperty(name, value) { this[name] = value; } }; this.dataset = {}; this.children = [];
    this.attributes = new Map(); this.captures = new Set(); this.clientWidth = 1000; this.clientHeight = 800;
  }
  append(...children) { for (const child of children) { child.parent = this; this.children.push(child); } }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  matches() { return false; }
  contains(element) { return element === this || this.children.some((child) => child.contains(element)); }
  closest(selector) {
    const match = selector.split(',').some((part) => part.startsWith('#') ? this.id === part.slice(1)
      : part === '[data-theme-panel]' ? this.dataset.themePanel !== undefined
      : part === '[data-paint-choice]' ? this.dataset.paintChoice !== undefined : this.tagName === part);
    return match ? this : this.parent?.closest(selector) ?? null;
  }
  focus() {
    if (document.activeElement !== this) document.activeElement?.blur();
    document.activeElement = this; this.dispatchEvent(new Event('focus'));
  }
  select() {}
  blur() {
    if (document.activeElement === this) { document.activeElement = undefined; this.dispatchEvent(new Event('blur')); }
  }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
  setPointerCapture(id) { this.captures.add(id); }
  hasPointerCapture(id) { return this.captures.has(id); }
  releasePointerCapture(id) {
    this.captures.delete(id);
    this.dispatchEvent(Object.assign(new Event('lostpointercapture'), { pointerId: id }));
  }
}
const descendants = (element) => element.children.flatMap((child) => [child, ...descendants(child)]);
function setup(t) {
  setMaxListeners(1000);
  const body = new ElementStub('body');
  const globals = { Element: ElementStub, window: new EventTarget(), document: {
    body, createElement: (tag) => new ElementStub(tag), getElementById: (id) => descendants(body).find((element) => element.id === id),
  } };
  const old = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  Object.assign(globalThis, globals);
  const originals = { colors: snapshotTheme(), metrics: snapshotMetrics() };
  resetTheme(); resetMetrics();
  const baseline = { colors: snapshotTheme(), metrics: snapshotMetrics() };
  const surface = new ElementStub(); surface.id = 'theme-panel'; body.append(surface);
  const panel = createThemePanel(surface);
  panel.setActive(true);
  const element = (id) => document.getElementById(id);
  const click = (id) => { const target = element(id); assert.ok(target && !target.disabled, id); target.dispatchEvent(new Event('click')); };
  const draft = (id, value) => { const input = element(id); input.value = String(value); input.dispatchEvent(new Event('input')); };
  const key = (target, key, extra = {}) => {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key, isComposing: false, altKey: false, metaKey: false, ctrlKey: false, shiftKey: false, ...extra });
    target.dispatchEvent(event); return event;
  };
  const pointer = (target, type, x, y, extra = {}) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1, isPrimary: true, pointerId: 1, ...extra });
    target.dispatchEvent(event); return event;
  };
  t.after(() => {
    panel.destroy(); restoreTheme(originals.colors); restoreMetrics(originals.metrics);
    for (const [key, descriptor] of old) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  });
  return { panel, surface, element, click, draft, key, pointer, baseline };
}

test('theme colors and metrics share session history, live previews and undoable reset', (t) => {
  const { panel, element, click, draft, key, baseline } = setup(t);
  click('theme-color-accent'); draft('theme-color-picker-h', 0); draft('theme-color-picker-s', 50);
  const color = { ...themeColor('accent') };
  assert.notDeepEqual(color, baseline.colors.accent);
  click('theme-color-picker-done');
  click('theme-spacing');
  const input = element('theme-metric-controlPadding'); input.focus();
  draft(input.id, 18); draft(input.id, 22);
  assert.equal(uiMetrics.controlPadding, 22);
  key(input, 'Enter');
  click('theme-undo');
  assert.equal(uiMetrics.controlPadding, baseline.metrics.controlPadding);
  assert.deepEqual(themeColor('accent'), color);
  click('theme-undo'); assert.deepEqual(snapshotTheme(), baseline.colors);
  click('theme-redo'); click('theme-redo');
  assert.equal(uiMetrics.controlPadding, 22);
  click('theme-reset');
  assert.deepEqual(snapshotTheme(), baseline.colors); assert.deepEqual(snapshotMetrics(), baseline.metrics);
  click('theme-undo'); assert.equal(uiMetrics.controlPadding, 22); assert.deepEqual(themeColor('accent'), color);
  assert.ok(panel.overlay.layers.length > 0);
});

test('Escape cancels a preview without hiding the persistent panel or recording history', (t) => {
  const { panel, surface, element, click, draft, key, baseline } = setup(t);
  click('theme-color-accent'); draft('theme-color-picker-h', 60);
  key(window, 'Escape');
  assert.equal(surface.hidden, false); assert.deepEqual(snapshotTheme(), baseline.colors);
  assert.equal(element('theme-undo').disabled, true);
  click('theme-spacing');
  const input = element('theme-metric-controlHeight'); input.focus(); draft(input.id, 44);
  key(input, 'Escape');
  assert.equal(uiMetrics.controlHeight, baseline.metrics.controlHeight);
  assert.equal(surface.hidden, false); assert.equal(element('theme-undo').disabled, true);
  key(surface, 'Escape');
  assert.equal(surface.hidden, false); assert.equal(surface.inert, false);
  assert.equal(input.hidden, false); assert.equal(panel.occluders.length, 1);
  assert.equal(element('theme-close'), undefined);
});

test('outside pointer commits popup, and screen changes preserve metric and color history', (t) => {
  const { panel, surface, element, click, draft, pointer, baseline } = setup(t);
  click('theme-color-surface'); draft('theme-color-picker-v', 60);
  const color = { ...themeColor('surface') };
  pointer(window, 'pointerdown', 100, 700);
  assert.equal(element('theme-color-picker').hidden, true); assert.equal(panel.occluders.length, 1);
  assert.deepEqual(themeColor('surface'), color);
  click('theme-spacing'); const input = element('theme-metric-toolbarGap'); input.focus(); draft(input.id, 12);
  panel.setActive(false);
  assert.equal(uiMetrics.toolbarGap, 12);
  assert.equal(surface.hidden, true); assert.equal(surface.inert, true);
  assert.equal(input.hidden, true); assert.equal(input.disabled, true);
  assert.deepEqual(panel.occluders, []);
  assert.deepEqual(panel.overlay, { rectangles: [], labels: [], icons: [] });
  panel.setActive(true);
  click('theme-undo'); assert.equal(uiMetrics.toolbarGap, baseline.metrics.toolbarGap);
  click('theme-undo'); assert.deepEqual(snapshotTheme(), baseline.colors);
  assert.equal(element('theme-undo').disabled, true);
});

test('sidebar fills its column after resizing and header drags do not move it', (t) => {
  const { panel, surface, pointer } = setup(t);
  const before = panel.occluders[0];
  assert.deepEqual(before, { x: 700, y: 0, width: 300, height: 800 });
  const hit = surface.children[0];
  assert.deepEqual([hit.style.left, hit.style.top, hit.style.width, hit.style.height], ['700px', '0px', '300px', '800px']);
  pointer(surface, 'pointerdown', before.x + 30, before.y + 20);
  pointer(surface, 'pointermove', -1000, 500);
  assert.deepEqual(panel.occluders[0], before);
  assert.equal(surface.captures.size, 0);
  surface.clientWidth = 640; surface.clientHeight = 480;
  assert.ok(panel.overlay.labels.some((label) => label.text === 'Theme'));
  assert.deepEqual(panel.occluders[0], { x: 340, y: 0, width: 300, height: 480 });
  assert.deepEqual([hit.style.left, hit.style.top, hit.style.width, hit.style.height], ['340px', '0px', '300px', '480px']);
  const wheel = Object.assign(new Event('wheel', { cancelable: true }), { deltaY: 60, deltaMode: 0 });
  surface.dispatchEvent(wheel);
  assert.equal(wheel.defaultPrevented, true);
});

test('activating the sidebar never steals keyboard focus and deactivation releases a numeric scrub', (t) => {
  const { panel, surface, element, click, pointer } = setup(t);
  assert.equal(document.activeElement, undefined);
  click('theme-spacing');
  const input = element('theme-metric-controlPadding'); input.focus();
  panel.setActive(true);
  assert.equal(document.activeElement, input);
  panel.finishEditing();
  const row = panel.overlay.layers.flatMap((layer) => layer.rectangles).find((rect) => rect.id === 'theme-metric-controlPadding');
  assert.ok(row);
  pointer(surface, 'pointerdown', row.x + row.width - 5, row.y + row.height / 2);
  assert.equal(surface.captures.size, 1);
  panel.setActive(false);
  assert.equal(surface.captures.size, 0);
  assert.equal(input.disabled, true);
  assert.equal(input.hidden, true);
});
