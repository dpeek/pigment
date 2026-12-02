import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { setMaxListeners } from 'node:events';
import { layoutLayers } from '../src/editor/layers-layout.ts';
import { layoutPropertiesPanel } from '../src/editor/properties-layout.ts';
import { createTooltipController, renderTooltip } from '../src/ui/tooltip.ts';

register(new URL('./editor-sidebar-test-loader.mjs', import.meta.url));
const { createEditor } = await import('../src/editor/editor.ts');

// Exercise the real view and controller together; only browser primitives are stubbed.
class ElementStub extends EventTarget {
  constructor(tagName = 'div') {
    super(); this.tagName = tagName; this.style = { setProperty(name, value) { this[name] = value; } }; this.dataset = {}; this.children = [];
    this.attributes = new Map(); this.captures = new Set(); this.clientWidth = 1280; this.clientHeight = 720;
  }
  append(...children) { for (const child of children) { child.parent = this; this.children.push(child); } }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  matches() { return false; }
  contains(element) { return element === this || this.children.some((child) => child.contains(element)); }
  closest(selector) {
    return selector.split(',').some((part) => part.startsWith('#') ? this.id === part.slice(1) : this.tagName === part)
      ? this : this.parent?.closest(selector) ?? null;
  }
  focus() {
    if (document.activeElement !== this) document.activeElement?.blur();
    document.activeElement = this; this.dispatchEvent(new Event('focus'));
  }
  select() {}
  blur() { if (document.activeElement === this) { document.activeElement = undefined; this.dispatchEvent(new Event('blur')); } }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
  setPointerCapture(id) { this.captures.add(id); }
  hasPointerCapture(id) { return this.captures.has(id); }
  releasePointerCapture(id) {
    if (this.captures.delete(id)) this.dispatchEvent(Object.assign(new Event('lostpointercapture'), { pointerId: id }));
  }
}
const descendants = (element) => element.children.flatMap((child) => [child, ...descendants(child)]);
function emit(target, type, extra = {}) {
  const event = Object.assign(new Event(type, { cancelable: true }), extra);
  target.dispatchEvent(event); return event;
}

function setup(t) {
  setMaxListeners(1000);
  const body = new ElementStub('body');
  const element = (id) => descendants(body).find((candidate) => candidate.id === id);
  const globals = {
    Element: ElementStub, HTMLElement: ElementStub, HTMLButtonElement: ElementStub,
    window: new EventTarget(), navigator: { platform: 'MacIntel' },
    OffscreenCanvas: class { getContext() { return { measureText: (text) => ({ width: text.length * 7 }) }; } },
    WheelEvent: { DOM_DELTA_PIXEL: 0, DOM_DELTA_LINE: 1, DOM_DELTA_PAGE: 2 },
    document: {
      body, createElement: (tag) => new ElementStub(tag), createElementNS: (_, tag) => new ElementStub(tag),
      getElementById: element, querySelector: (selector) => element(selector.slice(1)),
    },
  };
  const old = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  for (const id of ['editor-surface', 'editor-layers', 'editor-properties', 'editor-select-tool', 'editor-rectangle-tool',
    'editor-duplicate', 'editor-delete', 'editor-undo', 'editor-redo', 'editor-reset']) {
    const node = new ElementStub(id === 'editor-surface' ? 'svg' : id.startsWith('editor-') ? 'button' : 'div');
    node.id = id; body.append(node);
  }
  const surface = element('editor-surface');
  const scene = {
    background: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
    children: [{ type: 'rect', id: 'shape', x: 100, y: 100, width: 200, height: 120, cornerRadius: 10 }],
  };
  const editor = createEditor(surface, scene);
  const pointer = (type, x, y, extra = {}) => emit(surface, type, {
    clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1,
    pointerId: 1, isPrimary: true, shiftKey: false, ctrlKey: false, metaKey: false, ...extra,
  });
  const key = (type, key, extra = {}) => emit(window, type, {
    key, code: key === ' ' ? 'Space' : key, repeat: false, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...extra,
  });
  const wheel = (x, y, extra = {}) => emit(surface, 'wheel', {
    clientX: x, clientY: y, deltaX: 0, deltaY: 80, deltaMode: 0, ctrlKey: false, metaKey: false, ...extra,
  });
  t.after(() => {
    editor.destroy();
    for (const [key, descriptor] of old) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  });
  return { editor, scene, surface, element, pointer, key, wheel };
}

test('the focused toolbar button supplies the app tooltip and only its surface masks selection', (t) => {
  const { editor, surface, element } = setup(t);
  const tooltips = createTooltipController(window, new AbortController().signal);
  editor.setUiOccluders(editor.overlay, []);
  const mask = descendants(surface).find((node) => node.attributes.get('id') === 'editor-selection-mask');
  const occluders = mask.children.find((node) => node.tagName === 'g');
  const before = occluders.children.length;
  element('editor-rectangle-tool').focus();
  const overlay = editor.overlay;
  const target = tooltips.resolve(overlay.layers.flatMap((layer) => layer.tooltipTargets ?? []));
  assert.equal(target.id, 'editor-rectangle-tool');
  const tooltip = renderTooltip(target, surface.clientWidth, surface.clientHeight);
  editor.setUiOccluders(overlay, tooltip.rectangles);
  const { x, y, width, height, shadow } = tooltip.rectangles[0];
  assert.equal(shadow, 'tooltip');
  assert.equal(tooltip.clip, undefined);
  const content = tooltip.layers[0];
  assert.deepEqual(content.clip, { x, y, width, height });
  assert.deepEqual(content.labels.map((label) => label.text), ['Rectangle', 'R']);
  assert.ok(content.rectangles.some((rect) => rect.id === 'ui-tooltip-shortcut'));
  assert.equal(occluders.children.length, before + 1);
  assert.ok(occluders.children.some((node) => Object.entries({ x, y, width, height })
    .every(([key, value]) => node.attributes.get(key) === String(value))));
});

test('drop shadow controls preview a field, undo a scrub in one step and cancel color edits', (t) => {
  const { editor, surface, element, pointer, key } = setup(t);
  pointer('pointerdown', 180, 160); pointer('pointerup', 180, 160);
  const toggle = element('editor-shadow-toggle'), blur = element('editor-shadow-blur');
  assert.equal(blur.disabled, true);
  toggle.dispatchEvent(new Event('click'));
  assert.equal(toggle.attributes.get('aria-pressed'), 'true');
  assert.equal(blur.disabled, false);
  const shadow = () => editor.scene.children[0].dropShadow;
  blur.focus();
  blur.value = '20.5'; emit(blur, 'input');
  assert.equal(shadow().blur, 20.5);
  emit(blur, 'keydown', { key: 'Escape' });
  assert.equal(shadow().blur, 12);
  const layout = layoutPropertiesPanel(surface.clientWidth, surface.clientHeight, 0, 1);
  const { label } = layout.appearance.sections.shadow.offsetX;
  const x = label.x + label.width / 2, y = label.y + label.height / 2;
  pointer('pointerdown', x, y); pointer('pointermove', x - 8, y); pointer('pointermove', x - 16, y); pointer('pointerup', x - 16, y);
  assert.equal(shadow().offsetX, -16);
  key('keydown', 'z', { ctrlKey: true });
  assert.equal(shadow().offsetX, 0);
  key('keydown', 'z', { ctrlKey: true, shiftKey: true });
  assert.equal(shadow().offsetX, -16);
  element('editor-shadow-paint').dispatchEvent(new Event('click'));
  assert.equal(element('editor-paint-picker-linear').hidden, true);
  element('editor-color-picker-swatch-accent').dispatchEvent(new Event('click'));
  assert.equal(shadow().color.a, 1);
  key('keydown', 'Escape');
  assert.deepEqual(shadow().color, { r: 0, g: 0, b: 0, a: 0.32 });
  toggle.dispatchEvent(new Event('click'));
  assert.equal(shadow().enabled, false);
  toggle.dispatchEvent(new Event('click'));
  assert.equal(shadow().offsetX, -16);
  element('editor-fill-toggle').dispatchEvent(new Event('click'));
  element('editor-fill-paint').dispatchEvent(new Event('click'));
  assert.equal(element('editor-paint-picker-linear').hidden, false);
  assert.equal(element('editor-paint-picker-linear').disabled, false);
});

test('shadow fields display whole numbers and retain fractional edits', (t) => {
  const { editor, element, pointer } = setup(t);
  pointer('pointerdown', 180, 160); pointer('pointerup', 180, 160);
  element('editor-shadow-toggle').dispatchEvent(new Event('click'));
  for (const [id, draft, rounded] of [
    ['opacity', '37.5', '38'], ['offset-x', '-13.7', '-14'], ['offset-y', '4.25', '4'], ['blur', '6.5', '7'],
  ]) {
    const field = element(`editor-shadow-${id}`);
    field.focus();
    field.value = draft;
    emit(field, 'input');
    emit(field, 'keydown', { key: 'Enter' });
    assert.equal(field.value, rounded);
    field.focus();
    assert.equal(field.value, rounded);
    field.blur();
  }
  const { color, offsetX, offsetY, blur } = editor.scene.children[0].dropShadow;
  assert.deepEqual([color.a, offsetX, offsetY, blur], [0.375, -13.7, 4.25, 6.5]);
});

test('sidebar padding and panel gaps keep selection, drawing and camera gestures out of the document', (t) => {
  const { editor, scene, surface, pointer, key, wheel } = setup(t);
  pointer('pointerdown', 180, 160); pointer('pointerup', 180, 160);
  assert.equal(surface.dataset.selectedId, 'shape');
  const layers = layoutLayers(1280, 720, 1, 0).panel;
  const positions = [[984, 200], [1100, layers.y + layers.height + 6], [1100, 650]];
  for (const [x, y] of positions) {
    for (const modifiers of [{}, { ctrlKey: true }, { metaKey: true }]) {
      assert.equal(pointer('pointerdown', x, y, modifiers).defaultPrevented, true);
      pointer('pointermove', x - 40, y - 40, modifiers); pointer('pointerup', x - 40, y - 40, modifiers);
      assert.equal(surface.dataset.selectedId, 'shape');
      assert.equal(surface.dataset.gesture, '');
      assert.equal(wheel(x, y, modifiers).defaultPrevented, true);
    }
    key('keydown', ' ');
    pointer('pointerdown', x, y); pointer('pointermove', x - 40, y - 40); pointer('pointerup', x - 40, y - 40);
    key('keyup', ' ');
    key('keydown', 'r');
    pointer('pointerdown', x, y); pointer('pointermove', x - 40, y - 40); pointer('pointerup', x - 40, y - 40);
    key('keydown', 'v');
  }
  assert.deepEqual(editor.scene, scene);
  assert.deepEqual(editor.camera, { x: 0, y: 0, zoom: 1 });
});

test('docked native fields and layer selection use the same live stack bounds', (t) => {
  const { editor, surface, element, pointer, key } = setup(t);
  pointer('pointerdown', 180, 160); pointer('pointerup', 180, 160);
  for (let count = 1; count <= 4; count++) {
    const layout = layoutPropertiesPanel(1280, 720, 0, count);
    const width = layout.fields.find((field) => field.property === 'width');
    const input = element('editor-property-width');
    assert.equal(input.style['--numeric-top'], `${width.value.y}px`);
    assert.equal(input.style['--numeric-left'], `${width.value.x}px`);
    if (count < 4) key('keydown', 'd', { metaKey: true });
  }
  assert.equal(editor.scene.children.length, 4);
  const layers = layoutLayers(1280, 720, 4, 0);
  pointer('pointerdown', layers.scroll.viewport.x + 15, layers.scroll.viewport.y + 16);
  pointer('pointerup', layers.scroll.viewport.x + 15, layers.scroll.viewport.y + 16);
  assert.equal(surface.dataset.selectedId, editor.scene.children.at(-1).id);
});
