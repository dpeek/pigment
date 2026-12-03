import assert from 'node:assert/strict';
import test from 'node:test';
import { register } from 'node:module';
import { setMaxListeners } from 'node:events';
import { createMotion } from '../src/core/motion.ts';
import { uiLayers } from '../src/ui.ts';
import { restoreTheme, snapshotTheme, themeColor, updateThemeColor } from '../src/theme.ts';
import { restoreMetrics, snapshotMetrics, updateMetric } from '../src/ui/metrics.ts';
import { inspectorLabelStyle, restoreTypography, snapshotTypography, updateTypography } from '../src/ui/typography.ts';
import { ACCORDION_CONTENT_RADIUS, ACCORDION_PANEL_INSET, ACCORDION_PANEL_RADIUS } from '../src/ui/accordion-layout.ts';

register(new URL('./raster-test-loader.mjs', import.meta.url));
const { createComponentNavigation } = await import('../src/screens/component-navigation.ts');
const { iconCatalog } = await import('../src/icons/index.ts');
const destinations = ['Typography', 'Button', 'Select', 'Accordion', 'Numeric Field'];
const destinationIcons = ['case-sensitive', 'square-mouse-pointer', 'chevrons-up-down', 'list-collapse', 'hash'];
const event = (type, extra = {}) => Object.assign(new Event(type, { cancelable: true }), extra);
const center = (rect) => ({ clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2 });

class ElementStub extends EventTarget {
  children = []; attributes = {}; style = {}; captures = new Set(); clientWidth = 800; clientHeight = 600;
  append(...children) { for (const child of children) { this.children.push(child); child.parent = this; } }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
  contains(element) { return element === this || this.children.some((child) => child.contains(element)); }
  focus() {
    if (this.disabled) return;
    if (document.activeElement !== this) document.activeElement?.blur();
    document.activeElement = this; this.dispatchEvent(new Event('focus'));
  }
  blur() { if (document.activeElement === this) { document.activeElement = undefined; this.dispatchEvent(new Event('blur')); } }
  matches(selector) { return selector === this.pointerState || (selector === ':focus-visible' && document.activeElement === this); }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
  setPointerCapture(id) { this.captures.add(id); }
  hasPointerCapture(id) { return this.captures.has(id); }
  releasePointerCapture(id) { if (this.captures.delete(id)) this.dispatchEvent(event('lostpointercapture', { pointerId: id })); }
}
const descendants = (node) => node.children.flatMap((child) => [child, ...descendants(child)]);

function setup(t, motion) {
  setMaxListeners(1000);
  const globals = {
    document: { createElement: () => new ElementStub() }, window: new EventTarget(), Element: ElementStub,
    OffscreenCanvas: class { getContext() { return { measureText(text) {
      const size = Number(this.font.match(/([\d.]+)px/)[1]);
      return { width: text.length * size / 2, actualBoundingBoxAscent: size * 0.72 };
    } }; } },
  };
  const old = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  Object.assign(globalThis, globals);
  const theme = snapshotTheme(), typography = snapshotTypography(), metrics = snapshotMetrics();
  const surface = new ElementStub(), selected = [];
  const navigation = createComponentNavigation(surface, (page) => selected.push(page), motion);
  const rects = () => uiLayers(navigation.overlay).flatMap((layer) => layer.rectangles);
  const labels = () => uiLayers(navigation.overlay).flatMap((layer) => layer.labels);
  const icons = () => uiLayers(navigation.overlay).flatMap((layer) => layer.icons);
  const find = (id) => descendants(surface).find((element) => element.id === id);
  const rect = (id) => rects().find((rect) => rect.id === id);
  const key = (key) => window.dispatchEvent(event('keydown', { key }));
  const pointer = (type, point, extra = {}) => surface.dispatchEvent(event(type, {
    ...point, pointerId: 1, isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, pointerType: 'mouse', ...extra,
  }));
  t.after(() => {
    navigation.destroy(); assert.equal(surface.children.length, 0);
    restoreTheme(theme); restoreTypography(typography); restoreMetrics(metrics);
    for (const [key, descriptor] of old) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; }
  });
  return { navigation, pane: surface.children[0], surface, selected, find, rect, rects, labels, icons, key, pointer };
}

const wide = { x: 16, y: 74, width: 176, height: 224 };
const compact = { x: 16, y: 74, width: 176, height: 32 };
const popupViewport = { x: 0, y: 74, width: 390, height: 400 };

test('floating component navigation aligns native rows, type icons, and the selected page', (t) => {
  const { navigation, pane, selected, rect, labels, icons } = setup(t);
  navigation.update(wide, 'button', true);
  const [typography, button] = pane.children;
  assert.equal(pane.attributes['aria-label'], 'Component catalog');
  assert.equal(button.attributes['aria-current'], 'page');
  assert.equal(rect('component-navigation').shadow, 'panel');
  assert.equal(rect('component-navigation').cornerRadius, ACCORDION_PANEL_RADIUS);
  assert.equal(labels()[0].text, 'Components');
  assert.deepEqual(labels().slice(1).map(({ text }) => text), destinations);
  assert.deepEqual(icons().map(({ source }) => source), destinationIcons.map((id) => iconCatalog[id]));
  const row = rect('component-nav-typography');
  assert.equal(row.x, wide.x + ACCORDION_PANEL_INSET);
  assert.equal(row.width, wide.width - 2 * ACCORDION_PANEL_INSET);
  assert.equal(row.y, wide.y + ACCORDION_PANEL_INSET + 32);
  assert.equal(row.cornerRadius, ACCORDION_CONTENT_RADIUS);
  assert.deepEqual([row.x, row.y, row.width, row.height], [
    parseFloat(pane.style.left) + parseFloat(typography.style.left), parseFloat(pane.style.top) + parseFloat(typography.style.top),
    parseFloat(typography.style.width), parseFloat(typography.style.height),
  ]);
  button.dispatchEvent(event('keydown', { key: 'ArrowUp' }));
  assert.equal(document.activeElement, typography);
  typography.dispatchEvent(new Event('click'));
  assert.deepEqual(selected, ['typography']);
  navigation.update(wide, 'typography', true);
  const focused = rect('component-nav-typography'), gap = rect('component-nav-typography-focus-gap');
  assert.equal(focused.stroke.paint.color, themeColor('accent'));
  assert.equal(gap.x - focused.x, focused.stroke.width);
  assert.equal(gap.stroke.paint.color, themeColor('surface'));
  updateThemeColor('accent', { r: 0, g: 1, b: 0.75, a: 1 });
  assert.equal(rect('component-nav-typography').fill.color.g, 1);
  updateTypography({ baseSize: 28 });
  navigation.update(wide, 'typography', true);
  assert.equal(labels()[1].font, inspectorLabelStyle.font, 'navigation keeps a readable chrome scale when specimen typography grows');
  assert.equal(rect('component-nav-typography').height, row.height);
});

test('compact navigation exposes the current page and opens the same destinations with keyboard selection', (t) => {
  const { navigation, pane, selected, find, key, rect, labels, icons } = setup(t);
  navigation.update(compact, 'button', true, true, popupViewport);
  const picker = find('component-page-picker');
  assert.equal(picker.value, 'button');
  assert.equal(picker.attributes['aria-expanded'], 'false');
  assert.deepEqual(labels().map(({ text }) => text), ['Button']);
  assert.equal(icons()[0].source, iconCatalog['square-mouse-pointer']);
  assert.equal(rect('component-nav-button'), undefined);
  assert.equal(rect(picker.id).fill.type, 'liquid-glass');
  assert.equal(rect(picker.id).shadow, 'glass');
  assert.equal(rect(picker.id).cornerRadius, compact.height / 2);
  assert.ok(pane.children.slice(0, 5).every((button) => button.hidden && button.disabled));
  picker.focus(); key('Enter');
  assert.equal(rect('component-page-picker-highlight').shadow, 'focus');
  assert.equal(picker.attributes['aria-expanded'], 'true');
  assert.deepEqual(labels().slice(1).map(({ text }) => text), destinations);
  for (const [index, id] of destinationIcons.entries()) {
    const row = uiLayers(navigation.overlay).find((layer) => layer.rectangles.some((item) => item.id === `component-page-picker-row-${index}`));
    assert.equal(row.icons[0].source, iconCatalog[id], `${destinations[index]} uses its shared catalog icon in the picker`);
  }
  key('Home'); key('Enter');
  assert.deepEqual(selected, ['typography']);
  assert.equal(picker.attributes['aria-expanded'], 'false');
  assert.equal(document.activeElement, picker);
  navigation.update(compact, 'typography', true, true, popupViewport);
  assert.deepEqual(labels().map(({ text }) => text), ['Typography']);
  assert.equal(icons()[0].source, iconCatalog['case-sensitive']);
  key('End'); key('Enter');
  assert.deepEqual(selected, ['typography', 'numeric-field']);
  navigation.update(compact, 'numeric-field', true, true, popupViewport);
  assert.equal(icons()[0].source, iconCatalog.hash);
  for (const [bounds, active] of [[{ ...compact, width: 0 }, true], [{ ...compact, height: 0 }, true], [compact, false]]) {
    navigation.update(bounds, 'button', active, true, popupViewport);
    assert.equal(pane.hidden, true);
    assert.equal(picker.disabled, true);
    assert.equal(picker.attributes['aria-expanded'], 'false');
    assert.deepEqual(labels(), []);
  }
});

test('compact popup owns pointer, wheel and trailing clicks without reaching the preview', (t) => {
  const { navigation, surface, find, rect, pointer, selected, key } = setup(t);
  navigation.update(compact, 'button', true, true, popupViewport);
  let pointerDowns = 0, wheels = 0, clicks = 0;
  surface.addEventListener('pointerdown', () => pointerDowns++);
  surface.addEventListener('wheel', () => wheels++);
  surface.addEventListener('click', () => clicks++);
  const picker = find('component-page-picker');
  const triggerPoint = center(rect(picker.id));
  pointer('pointermove', triggerPoint, { buttons: 0 });
  assert.equal(rect('component-page-picker-highlight').fill.color.a, themeColor('text').a * 0.1);
  pointer('pointerdown', triggerPoint);
  assert.equal(rect('component-page-picker-highlight').fill.color.a, themeColor('text').a * 0.18);
  pointer('pointerup', triggerPoint);
  assert.equal(pointerDowns, 0);
  assert.equal(picker.attributes['aria-expanded'], 'true');
  const popup = rect('component-page-picker-select-popup');
  assert.ok(popup.y >= popupViewport.y && popup.y + popup.height <= popupViewport.y + popupViewport.height);
  const wheel = event('wheel', { ...center(popup), deltaY: 80, deltaMode: 0 });
  surface.dispatchEvent(wheel);
  assert.equal(wheel.defaultPrevented, true);
  assert.equal(wheels, 0);
  const point = center(rect('component-page-picker-row-4'));
  pointer('pointerdown', point, { pointerType: 'touch', pointerId: 2 });
  pointer('pointerup', point, { pointerType: 'touch', pointerId: 2 });
  assert.deepEqual(selected, ['numeric-field']);
  assert.equal(picker.attributes['aria-expanded'], 'false');
  assert.equal(document.activeElement, picker);
  const click = event('click', { ...point, detail: 1, pointerType: 'touch', pointerId: 2 });
  surface.dispatchEvent(click);
  assert.equal(click.defaultPrevented, true);
  assert.equal(clicks, 0, 'the click after a popup closes cannot activate the newly exposed control');
  surface.dispatchEvent(event('click', { detail: 0 }));
  assert.equal(clicks, 1, 'keyboard activation remains independent of pointer release suppression');
  picker.focus(); key('Enter'); key('Escape');
  assert.equal(picker.attributes['aria-expanded'], 'false');
  assert.equal(document.activeElement, picker);
  key('Enter');
  pointer('pointerdown', { clientX: 380, clientY: 460 });
  assert.equal(picker.attributes['aria-expanded'], 'false');
});

test('switching navigation layout transfers focus and leaving the screen closes its picker', (t) => {
  const { navigation, pane, find, key, rect } = setup(t);
  navigation.update(wide, 'select', true);
  pane.children[2].focus();
  navigation.update(compact, 'select', true, true, popupViewport);
  const picker = find('component-page-picker');
  assert.equal(document.activeElement, picker);
  key('Enter');
  navigation.update(wide, 'select', true);
  assert.equal(document.activeElement, pane.children[2]);
  assert.equal(picker.attributes['aria-expanded'], 'false');
  navigation.update(compact, 'select', true, true, popupViewport);
  key('Enter');
  navigation.update(compact, 'select', false, true, popupViewport);
  assert.equal(picker.attributes['aria-expanded'], 'false');
  assert.equal(rect('component-page-picker-select-popup'), undefined);
});

test('navigation hover and press animate while focus and current page take effect immediately', (t) => {
  let now = 0, requests = 0;
  const motion = createMotion(() => requests++, () => now);
  const { navigation, pane, rect: lookup } = setup(t, motion);
  navigation.update(wide, 'button', true);
  const [button] = pane.children;
  const rect = () => lookup('component-nav-typography');
  assert.deepEqual(rect().fill.color, themeColor('surface'));
  button.pointerState = ':hover'; button.focus();
  assert.deepEqual(rect().fill.color, themeColor('surface'));
  assert.equal(rect().stroke.paint.color, themeColor('accent'));
  motion.sample(now = 40);
  const partial = rect().fill.color;
  assert.ok(partial.r > themeColor('surface').r && partial.r < themeColor('hover').r);
  button.pointerState = ':active';
  assert.deepEqual(rect().fill.color, partial);
  motion.sample(now = 100);
  assert.deepEqual(rect().fill.color, themeColor('pressed'));
  navigation.update(wide, 'typography', true);
  assert.deepEqual(rect().fill.color, themeColor('accent'));
  navigation.update(wide, 'button', true);
  button.pointerState = ':hover';
  assert.deepEqual(rect().fill.color, themeColor('hover'));
  button.pointerState = ':active';
  assert.deepEqual(rect().fill.color, themeColor('hover'));
  navigation.update(wide, 'button', false);
  const before = requests; motion.sample(now = 110);
  assert.equal(requests, before);
});

test('floating rows remeasure shared padding while compact choices retain readable labels', (t) => {
  const { navigation, pane, rect, labels, icons, find, key } = setup(t);
  const bounds = { ...wide, width: 260, height: 600 };
  navigation.update(bounds, 'button', true);
  const before = rect('component-nav-typography');
  updateMetric('controlPaddingXEm', 1.5); updateMetric('controlPaddingYEm', 1.2); updateMetric('listItemRadius', 9);
  navigation.update(bounds, 'button', true);
  const after = rect(before.id), label = labels()[1], icon = icons()[0];
  assert.equal(after.cornerRadius, ACCORDION_CONTENT_RADIUS, 'nested rows retain the panel-derived radius');
  assert.ok(after.height > before.height);
  assert.equal(parseFloat(pane.children[0].style.height), after.height);
  assert.equal(icon.x - after.x, Math.round(inspectorLabelStyle.fontSize * 1.5));
  assert.ok(label.x > icon.x + icon.width);
  assert.equal(label.text, 'Typography');
  updateTypography({ baseSize: 28 });
  navigation.update({ ...compact, width: 212 }, 'button', true, true, popupViewport);
  find('component-page-picker').focus(); key('Enter');
  assert.deepEqual(labels().slice(1).map(({ text, font }) => [text, font]), destinations.map((label) => [label, inspectorLabelStyle.font]));
});
