import assert from 'node:assert/strict';
import test from 'node:test';
import { register } from 'node:module';
import { setMaxListeners } from 'node:events';

register(new URL('./raster-test-loader.mjs', import.meta.url));
const { createComponentsScreen } = await import('../src/screens/components.ts');
const { snapshotTheme, restoreTheme, themeColor, updateThemeColor } = await import('../src/theme.ts');
const { snapshotMetrics, restoreMetrics, updateMetric } = await import('../src/ui/metrics.ts');
const { appWorkspaceBounds, appSidebarBounds } = await import('../src/app-layout.ts');

class ElementStub extends EventTarget {
  constructor(tagName = 'section') {
    super(); this.tagName = tagName; this.style = {}; this.dataset = {}; this.children = [];
    this.attributes = new Map(); this.captures = new Set(); this.clientWidth = 1000; this.clientHeight = 800;
  }
  append(...children) { for (const child of children) { child.parent = this; this.children.push(child); } }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  closest(selector) { return this.tagName === selector ? this : this.parent?.closest(selector) ?? null; }
  matches() { return document.activeElement === this; }
  focus() { if (this.disabled) return; if (document.activeElement !== this) document.activeElement?.blur(); document.activeElement = this; this.dispatchEvent(new Event('focus')); }
  blur() { if (document.activeElement === this) { document.activeElement = undefined; this.dispatchEvent(new Event('blur')); } }
  getBoundingClientRect() {
    const parent = this.parent?.getBoundingClientRect() ?? { left: 0, top: 0 };
    const left = parent.left + (parseFloat(this.style.left) || 0), top = parent.top + (parseFloat(this.style.top) || 0);
    const width = this.style.width === undefined ? this.clientWidth : parseFloat(this.style.width);
    const height = this.style.height === undefined ? this.clientHeight : parseFloat(this.style.height);
    return { left, top, width, height, right: left + width, bottom: top + height };
  }
  setPointerCapture(id) { this.captures.add(id); }
  hasPointerCapture(id) { return this.captures.has(id); }
  releasePointerCapture(id) { this.captures.delete(id); this.dispatchEvent(Object.assign(new Event('lostpointercapture'), { pointerId: id })); }
}
const descendants = (element) => element.children.flatMap((child) => [child, ...descendants(child)]);
const event = (type, data = {}) => Object.assign(new Event(type, { cancelable: true }), data);

function setup(t) {
  setMaxListeners(1000);
  const globals = { Element: ElementStub, window: new EventTarget(), document: { createElement: (tag) => new ElementStub(tag) },
    OffscreenCanvas: class { getContext() { return { measureText: (text) => ({ width: text.length * 6 }) }; } } };
  const old = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  Object.assign(globalThis, globals);
  const theme = snapshotTheme();
  const metrics = snapshotMetrics();
  const surface = new ElementStub();
  const screen = createComponentsScreen(surface);
  screen.setActive(true);
  const button = (variant = 'icon') => descendants(surface).find((item) => item.id === `component-button-${variant}`);
  const selected = (variant = 'icon') => button(variant).attributes.get('aria-pressed') === 'true';
  const pointer = (type, { variant = 'icon', outside = false, pointerId = 1, ...extra } = {}) => {
    const bounds = button(variant).getBoundingClientRect();
    button(variant).dispatchEvent(event(type, { pointerId, isPrimary: true, button: 0,
      clientX: outside ? bounds.right + 20 : bounds.left + bounds.width / 2, clientY: bounds.top + bounds.height / 2, ...extra }));
  };
  const key = (target, type, key, extra = {}) => {
    const value = event(type, { key, repeat: false, altKey: false, ctrlKey: false, metaKey: false, ...extra });
    target.dispatchEvent(value); return value;
  };
  t.after(() => {
    screen.destroy(); restoreTheme(theme); restoreMetrics(metrics);
    for (const [key, descriptor] of old) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; }
  });
  return { screen, surface, button, selected, pointer, key };
}

test('live buttons activate once on release, cancel outside, and survive synchronous capture loss', (t) => {
  const { screen, button, selected, pointer } = setup(t);
  pointer('pointerdown');
  assert.equal(selected(), false);
  assert.deepEqual(screen.overlay.rectangles.find((rect) => rect.id === 'component-live-button-icon').fill.color, themeColor('pressed'));
  pointer('pointerup');
  button().dispatchEvent(event('click', { detail: 1 }));
  assert.equal(selected(), true, 'the subsequent native click does not toggle twice');
  assert.equal(button().captures.size, 0);
  pointer('pointerdown'); pointer('pointermove', { outside: true }); pointer('pointerup', { outside: true });
  assert.equal(selected(), true);
  pointer('pointerdown'); pointer('pointercancel'); pointer('pointerup');
  assert.equal(selected(), true);
  pointer('pointerdown'); pointer('pointerup', { pointerId: 2 });
  assert.equal(button().captures.size, 1, 'another pointer cannot finish the press');
  pointer('pointerup');
  assert.equal(selected(), false);
});

test('keyboard and assistive activation toggle while Escape, blur and screen departure cancel', (t) => {
  const { screen, surface, button, selected, pointer, key } = setup(t);
  const target = button('text'); target.focus();
  key(target, 'keydown', ' '); key(target, 'keyup', ' ');
  assert.equal(selected('text'), true);
  key(target, 'keydown', 'Enter'); key(target, 'keyup', 'Enter');
  assert.equal(selected('text'), false);
  key(target, 'keydown', ' '); key(surface, 'keydown', 'Escape');
  assert.equal(key(target, 'keyup', ' ').defaultPrevented, true, 'cancellation suppresses native Space activation');
  assert.equal(selected('text'), false);
  target.dispatchEvent(event('click', { detail: 0 }));
  assert.equal(selected('text'), true);
  pointer('pointerdown'); window.dispatchEvent(new Event('blur')); pointer('pointerup');
  assert.equal(selected(), false);
  pointer('pointerdown'); screen.setActive(false); pointer('pointerup');
  assert.equal(selected(), false);
  assert.equal(button().captures.size, 0);
  assert.equal(target.disabled, true);
  target.dispatchEvent(event('click', { detail: 0 }));
  assert.equal(selected('text'), true);
  screen.setActive(true);
  assert.equal(selected('text'), true, 'selection persists when returning to the explorer');
});

test('scrolling and keyboard focus share geometry, and pinned states follow live theme tokens', (t) => {
  const { screen, surface, button, key } = setup(t);
  surface.clientWidth = 640; surface.clientHeight = 240;
  key(surface, 'keydown', 'End');
  const scroll = Number(surface.dataset.scrollOffset);
  assert.ok(scroll > 0);
  button('icon-text').focus();
  assert.ok(Number(surface.dataset.scrollOffset) < scroll);
  const bounds = button('icon-text').getBoundingClientRect();
  assert.ok(bounds.top >= 0 && bounds.bottom <= surface.clientHeight);
  const accent = { r: 1, g: 0.1, b: 0.2, a: 0.7 };
  updateThemeColor('accent', accent);
  const drawing = screen.overlay;
  assert.deepEqual(drawing.clip, appWorkspaceBounds(surface.clientWidth, surface.clientHeight));
  const sidebar = appSidebarBounds(surface.clientWidth, surface.clientHeight);
  assert.ok(bounds.left >= drawing.clip.x && bounds.right <= sidebar.x);
  const thumb = drawing.layers[0].rectangles.find((rect) => rect.id === 'components-scrollbar');
  assert.ok(thumb.x + thumb.width <= sidebar.x);
  for (const variant of ['icon', 'text', 'icon-text']) {
    assert.deepEqual(drawing.rectangles.find((rect) => rect.id === `component-${variant}-selected`).fill.color, accent);
  }
  assert.equal(descendants(surface).filter((item) => item.tagName === 'button').length, 3, 'pinned states never add interactive targets');
  assert.equal(descendants(surface).filter((item) => item.tagName === 'p').length, 18);
});

test('metric previews update native button hit areas together with the GPU at unchanged viewport size', (t) => {
  const { screen, surface, button, pointer, selected } = setup(t);
  const original = button('icon-text').getBoundingClientRect();
  updateMetric('controlHeight', 44);
  updateMetric('inlineIconSize', 24);
  updateMetric('controlPadding', 24);
  updateMetric('contentGap', 20);
  const drawing = screen.overlay;
  const rectangle = drawing.rectangles.find((item) => item.id === 'component-live-button-icon-text');
  const hit = button('icon-text').getBoundingClientRect();
  assert.notEqual(hit.height, original.height);
  assert.ok(hit.width > original.width);
  assert.deepEqual({ x: hit.left, y: hit.top, width: hit.width, height: hit.height },
    { x: rectangle.x, y: rectangle.y, width: rectangle.width, height: rectangle.height });
  assert.equal(hit.height, 44);
  assert.deepEqual(drawing.clip, appWorkspaceBounds(surface.clientWidth, surface.clientHeight));
  assert.ok(hit.right <= appSidebarBounds(surface.clientWidth, surface.clientHeight).x);
  pointer('pointerdown', { variant: 'icon-text' }); pointer('pointerup', { variant: 'icon-text' });
  assert.equal(selected('icon-text'), true);
  assert.equal(surface.clientWidth, 1000);
});

test('an empty explorer viewport cancels presses and removes unreachable buttons from focus', (t) => {
  const { screen, surface, button, pointer, selected } = setup(t);
  pointer('pointerdown');
  assert.equal(document.activeElement, button());
  surface.clientWidth = 348;
  assert.equal(screen.overlay.clip.width, 0);
  assert.equal(button().captures.size, 0);
  assert.notEqual(document.activeElement, button());
  for (const variant of ['icon', 'text', 'icon-text']) {
    assert.equal(button(variant).disabled, true);
    assert.equal(button(variant).style.width, '0px');
    button(variant).focus();
    assert.notEqual(document.activeElement, button(variant));
    button(variant).dispatchEvent(event('click', { detail: 0 }));
    assert.equal(selected(variant), false);
  }
  pointer('pointerup');
  screen.setActive(false); screen.setActive(true);
  assert.equal(button().disabled, true, 'returning to the screen must not enable clipped controls');
  surface.clientWidth = 1000;
  screen.overlay;
  assert.equal(button().disabled, false);
  pointer('pointerdown'); pointer('pointerup');
  assert.equal(selected(), true, 'controls return when the viewport has room');
});

test('wheel scrolling belongs only to the explorer workspace', (t) => {
  const { screen, surface } = setup(t);
  surface.clientHeight = 300;
  const workspace = screen.overlay.clip;
  const wheel = (clientX) => {
    const value = event('wheel', { clientX, clientY: 120, deltaY: 100, deltaMode: 0, ctrlKey: false, metaKey: false });
    surface.dispatchEvent(value);
    return value;
  };
  assert.equal(wheel(workspace.x + workspace.width / 2).defaultPrevented, true);
  assert.equal(Number(surface.dataset.scrollOffset), 100);
  assert.equal(wheel(workspace.x - 1).defaultPrevented, false, 'the navigation dock owns its wheel input');
  assert.equal(wheel(workspace.x + workspace.width).defaultPrevented, false, 'the theme sidebar owns its wheel input');
  assert.equal(Number(surface.dataset.scrollOffset), 100);
});
