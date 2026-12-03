import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { setMaxListeners } from 'node:events';
import { createMotion } from '../src/core/motion.ts';

register(new URL('./raster-test-loader.mjs', import.meta.url));
const { createPaintPicker } = await import('../src/ui/color-picker.ts');
const { layoutColorPicker } = await import('../src/ui/color-picker-layout.ts');
const { themeColor, updateThemeColor, snapshotTheme, restoreTheme } = await import('../src/theme.ts');

class ElementStub extends EventTarget {
  constructor(tagName = 'div') {
    super(); this.tagName = tagName; this.style = {}; this.dataset = {}; this.children = [];
    this.attributes = new Map(); this.captures = new Set(); this.clientWidth = 1000; this.clientHeight = 800;
  }
  append(child) { child.parent = this; this.children.push(child); }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  matches() { return false; }
  contains(element) { return element === this || this.children.some((child) => child.contains(element)); }
  closest(selector) { return selector === '[data-paint-choice]' && this.dataset.paintChoice ? this : this.parent?.closest(selector) ?? null; }
  focus() {
    document.activeElement?.blur(); document.activeElement = this; this.dispatchEvent(new Event('focus'));
  }
  blur() {
    if (document.activeElement === this) { document.activeElement = undefined; this.dispatchEvent(new Event('blur')); }
  }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
  setPointerCapture(id) { this.captures.add(id); }
  hasPointerCapture(id) { return this.captures.has(id); }
  releasePointerCapture(id) { this.captures.delete(id); this.onRelease?.(id); }
}

function descendants(element) { return element.children.flatMap((child) => [child, ...descendants(child)]); }

function setup(t, initial = { type: 'solid', color: { r: 1, g: 0, b: 0, a: 0.4 } }, config = {}) {
  setMaxListeners(1000);
  const globals = { Element: ElementStub, window: new EventTarget(), document: {
    body: new ElementStub('body'), createElement: (tag) => new ElementStub(tag),
  } };
  const old = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  Object.assign(globalThis, globals);
  const theme = snapshotTheme();
  let paint = initial;
  const changes = [], closes = [];
  const surface = new ElementStub('svg');
  const picker = createPaintPicker(surface, {
    ...config,
    change(change) {
      changes.push(change);
      if (change.kind === 'color') {
        if (config.solidOnly) paint = { type: 'solid', color: change.color };
        else if (paint.type !== 'linear-gradient') paint = { ...paint, color: change.color };
        else paint = { ...paint, colors: paint.colors.map((color, i) => i === change.stop ? change.color : color) };
      } else {
        const color = paint.type === 'linear-gradient' ? paint.colors[0] : paint.color;
        paint = change.mode === 'linear-gradient'
          ? { type: change.mode, start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, colors: [color, color] }
          : { type: change.mode, color };
      }
      return paint;
    },
    close(commit) { closes.push(commit); },
  });
  const anchor = { x: 764, y: 100, width: 220, height: 32 };
  picker.open(paint, anchor, 'Fill');
  const layout = () => layoutColorPicker(surface.clientWidth, surface.clientHeight, anchor, paint.type, config);
  const button = (suffix) => descendants(document.body).find((child) => child.id === `${config.idPrefix ?? 'editor-color-picker'}-${suffix}`);
  function pointer(type, point, extra = {}) {
    return picker.handlePointer(Object.assign(new Event(type, { cancelable: true }), {
      clientX: point.x, clientY: point.y, pointerId: 1, button: 0, buttons: 1, isPrimary: true, ...extra,
    }));
  }
  function swatchPoint(token) {
    const { bounds } = layout().swatches.find((swatch) => swatch.token === token);
    return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  }
  function key(key, target) {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key, isComposing: false });
    if (target) Object.defineProperty(event, 'target', { value: target });
    window.dispatchEvent(event);
    return event;
  }
  t.after(() => {
    picker.destroy(); restoreTheme(theme);
    for (const [key, descriptor] of old) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return { picker, surface, changes, closes, layout, button, pointer, swatchPoint, key, paint: () => paint };
}

test('the picker shadow extends beyond the content clip and passes clicks through', (t) => {
  const { picker, layout, pointer } = setup(t);
  const { panel } = layout();
  const overlay = picker.overlay;
  assert.equal(overlay.rectangles[0].shadow, 'panel');
  assert.equal(overlay.clip, undefined);
  assert.deepEqual(overlay.layers[0].clip, panel);
  const shadowPoint = { x: panel.x + panel.width / 2, y: panel.y + panel.height + 3 };
  assert.equal(picker.hit(shadowPoint), false);
  assert.equal(pointer('pointerdown', shadowPoint), false);
});

test('theme swatches copy the current RGBA value into a solid paint without keeping a token link', (t) => {
  const { button, changes, paint } = setup(t);
  const color = { r: 0.2, g: 0.4, b: 0.6, a: 0.35 };
  updateThemeColor('accent', color);
  const swatch = button('swatch-accent');
  assert.equal(swatch.attributes.get('aria-label'), 'Use accent color');
  swatch.dispatchEvent(new Event('click'));
  assert.deepEqual(changes, [{ kind: 'color', stop: 0, color }]);
  assert.notEqual(paint().color, themeColor('accent'));
  updateThemeColor('accent', { r: 1, g: 0, b: 1, a: 1 });
  assert.deepEqual(paint().color, color);
});

test('a theme swatch replaces only the selected gradient stop and preserves its alpha and geometry', (t) => {
  const original = { type: 'linear-gradient', start: { x: 2, y: 3 }, end: { x: 82, y: 50 },
    colors: [{ r: 1, g: 0, b: 0, a: 0.4 }, { r: 0, g: 0, b: 1, a: 0.8 }] };
  const { button, paint, changes } = setup(t, original);
  const end = descendants(document.body).find((child) => child.id === 'editor-paint-picker-end');
  end.dispatchEvent(new Event('click'));
  const expected = { ...themeColor('text-muted') };
  button('swatch-text-muted').dispatchEvent(new Event('click'));
  assert.deepEqual(changes, [{ kind: 'color', stop: 1, color: expected }]);
  assert.deepEqual(paint(), { ...original, colors: [original.colors[0], expected] });
  updateThemeColor('text-muted', { r: 0, g: 1, b: 0, a: 0.2 });
  assert.deepEqual(paint().colors[1], expected);
});

test('swatches apply on matching pointer-up only and release capture on cancellation', (t) => {
  const { pointer, swatchPoint, surface, changes, picker } = setup(t);
  const point = swatchPoint('accent');
  pointer('pointerdown', point);
  assert.equal(changes.length, 0);
  pointer('pointerup', point, { pointerId: 2 });
  assert.equal(changes.length, 0);
  pointer('pointerup', { x: 0, y: 0 });
  assert.equal(changes.length, 0);
  assert.equal(surface.captures.size, 0);
  pointer('pointerdown', point);
  pointer('pointercancel', point);
  assert.equal(surface.captures.size, 0);
  pointer('pointerup', point);
  assert.equal(changes.length, 0);
  pointer('pointerdown', point);
  pointer('pointerup', point);
  assert.equal(changes.length, 1);
  assert.equal(picker.isOpen, true);
});

test('swatch backplates retarget into a press while their paint stays exact, and closing releases the transition', (t) => {
  let now = 0, requests = 0;
  const motion = createMotion(() => requests++, () => now);
  const { pointer, swatchPoint, picker } = setup(t, undefined, { motion });
  const color = (id) => picker.overlay.layers[0].rectangles.find((rect) => rect.id === id).fill.color;
  const id = 'ui-color-picker-swatch-accent';
  const background = () => color(`${id}-background`);
  const point = swatchPoint('accent');
  assert.deepEqual(background(), themeColor('field-background'));
  pointer('pointermove', point);
  assert.deepEqual(background(), themeColor('field-background'));
  motion.sample(now = 45);
  const hover = background();
  assert.notDeepEqual(hover, themeColor('field-background'));
  assert.notDeepEqual(hover, themeColor('hover'));
  assert.deepEqual(color(id), themeColor('accent'));
  pointer('pointerdown', point);
  assert.deepEqual(background(), hover);
  motion.sample(now += 60);
  assert.deepEqual(background(), themeColor('pressed'));
  pointer('pointerup', point);
  assert.deepEqual(background(), themeColor('pressed'));
  assert.deepEqual(color(id), themeColor('accent'));
  picker.close();
  requests = 0;
  motion.sample(now += 15);
  assert.equal(requests, 0);
});

test('synchronous capture loss preserves swatch hover and matching swatch or Done clicks', (t) => {
  const { pointer, swatchPoint, surface, changes, closes, layout, picker } = setup(t);
  surface.onRelease = (pointerId) => pointer('lostpointercapture', { x: 0, y: 0 }, { pointerId });
  const point = swatchPoint('accent');
  pointer('pointerdown', point);
  pointer('pointerup', point);
  assert.equal(changes.length, 1);
  const swatch = picker.overlay.layers[0].rectangles.find((r) => r.id === 'ui-color-picker-swatch-accent-background');
  assert.deepEqual(swatch.fill.color, themeColor('hover'));
  const { done } = layout();
  const donePoint = { x: done.x + done.width / 2, y: done.y + done.height / 2 };
  pointer('pointerdown', donePoint);
  pointer('pointerup', donePoint);
  assert.deepEqual(closes, [true]);
});

test('swatch hover and keyboard focus show token names and Enter keeps the picker open', (t) => {
  const { pointer, swatchPoint, picker, button, key, closes } = setup(t);
  const labels = () => picker.overlay.layers.flatMap((layer) => layer.labels).map((label) => label.text);
  pointer('pointermove', swatchPoint('canvas-background'));
  assert.ok(labels().includes('canvas-background'));
  picker.clearHover();
  const swatch = button('swatch-border');
  swatch.focus();
  assert.ok(labels().includes('border'));
  assert.equal(key('Enter', swatch).defaultPrevented, false);
  swatch.dispatchEvent(new Event('click'));
  assert.equal(picker.isOpen, true);
  assert.deepEqual(closes, []);
  key('Escape', swatch);
  assert.deepEqual(closes, [false]);
  assert.equal(picker.isOpen, false);
});

test('solid-only token pickers use distinct semantic IDs and expose no mode or stop choices', (t) => {
  const initial = { type: 'linear-gradient', start: { x: 0, y: 0 }, end: { x: 1, y: 1 },
    colors: [{ r: 1, g: 0, b: 0, a: 1 }, { r: 0, g: 0, b: 1, a: 1 }] };
  const { picker, button, paint } = setup(t, initial, { solidOnly: true, idPrefix: 'theme-color-picker' });
  assert.ok(button('h'));
  assert.ok(button('done'));
  assert.equal(document.activeElement, button('h'));
  assert.equal(button('solid'), undefined);
  assert.equal(button('linear'), undefined);
  assert.equal(button('glass'), undefined);
  assert.equal(button('start'), undefined);
  assert.equal(button('end'), undefined);
  const ids = picker.overlay.layers.flatMap((layer) => layer.rectangles).map((rect) => rect.id);
  assert.ok(!ids.includes('ui-paint-picker-gradient'));
  button('swatch-accent').dispatchEvent(new Event('click'));
  assert.equal(paint().type, 'solid');
});

test('Glass is selectable by pointer and keyboard and edits its tint as a single color', (t) => {
  const { picker, pointer, layout, paint, button, changes } = setup(t);
  const glass = descendants(document.body).find((child) => child.id === 'editor-paint-picker-glass');
  assert.equal(glass.textContent, 'Liquid glass paint');
  assert.equal(glass.attributes.get('aria-pressed'), 'false');
  const bounds = layout().glass;
  const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  pointer('pointerdown', point);
  pointer('pointerup', point);
  assert.equal(paint().type, 'liquid-glass');
  assert.deepEqual(changes[0], { kind: 'paintMode', mode: 'liquid-glass' });
  assert.equal(glass.attributes.get('aria-pressed'), 'true');
  assert.ok(picker.overlay.layers[0].labels.some((label) => label.text === 'Glass'));
  assert.ok(!picker.overlay.layers[0].rectangles.some((rect) => rect.id === 'ui-paint-picker-gradient'));
  const start = descendants(document.body).find((child) => child.id === 'editor-paint-picker-start');
  assert.equal(start.hidden, true);
  const alpha = button('a');
  alpha.value = '25';
  alpha.dispatchEvent(new Event('input'));
  assert.equal(paint().type, 'liquid-glass');
  assert.equal(paint().color.a, 0.25);
  assert.equal(changes.at(-1).stop, 0);
  const solid = descendants(document.body).find((child) => child.id === 'editor-paint-picker-solid');
  solid.dispatchEvent(new Event('click'));
  glass.dispatchEvent(new Event('click'));
  assert.equal(paint().type, 'liquid-glass');
});

test('opening an existing glass paint focuses Glass and preserves its optical settings', (t) => {
  const initial = { type: 'liquid-glass', color: { r: 0.8, g: 0.9, b: 1, a: 0.7 }, refraction: 20, blur: 4 };
  const { button, paint } = setup(t, initial);
  assert.equal(document.activeElement.id, 'editor-paint-picker-glass');
  button('swatch-accent').dispatchEvent(new Event('click'));
  assert.deepEqual(paint(), { ...initial, color: themeColor('accent') });
});
