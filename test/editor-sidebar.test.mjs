import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { setMaxListeners } from 'node:events';
import { layoutLayers } from '../src/editor/layers-layout.ts';
import { layoutPropertiesPanel } from '../src/editor/properties-layout.ts';
import { createTooltipController, renderTooltip } from '../src/ui/tooltip.ts';

register(new URL('./editor-sidebar-test-loader.mjs', import.meta.url));
const { createEditor } = await import('../src/editor/editor.ts');
const { iconIds } = await import('../src/icons/index.ts');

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
    OffscreenCanvas: class { getContext() {
      return { font: '', measureText(text) {
        const size = parseFloat(this.font) || 14;
        const width = text.length * size / 2;
        return { width, fontBoundingBoxAscent: size * 0.8, fontBoundingBoxDescent: size * 0.2,
          actualBoundingBoxLeft: 0, actualBoundingBoxRight: width,
          actualBoundingBoxAscent: size * 0.7, actualBoundingBoxDescent: 0 };
      } };
    } },
    WheelEvent: { DOM_DELTA_PIXEL: 0, DOM_DELTA_LINE: 1, DOM_DELTA_PAGE: 2 },
    document: {
      body, createElement: (tag) => new ElementStub(tag), createElementNS: (_, tag) => new ElementStub(tag),
      getElementById: element, querySelector: (selector) => element(selector.slice(1)),
    },
  };
  const old = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  for (const id of ['editor-surface', 'editor-layers', 'editor-properties', 'editor-select-tool', 'editor-rectangle-tool', 'editor-text-tool', 'editor-icon-tool',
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

test('the icon tool places a catalogue view at a click or draws a square in any direction', (t) => {
  const { editor, surface, element, key, pointer, wheel } = setup(t);
  const last = () => editor.scene.children.at(-1);
  key('keydown', 'i');
  pointer('pointerdown', 400, 260); pointer('pointerup', 401, 261);
  assert.deepEqual([last().type, last().iconId, last().x, last().y, last().width, last().height],
    ['icon', 'check', 400, 260, 24, 24]);
  assert.equal(surface.dataset.tool, 'select');
  const original = last();
  pointer('pointerdown', 424, 272); pointer('pointerup', 440, 272, { altKey: true });
  assert.deepEqual([last().x, last().y, last().width, last().height], [400, 252, 40, 40]);
  key('keydown', 'z', { metaKey: true });
  emit(element('editor-icon-tool'), 'click');
  pointer('pointerdown', 500, 200); pointer('pointermove', 470, 220);
  assert.deepEqual([last().x, last().y, last().width, last().height], [470, 200, 30, 30]);
  pointer('pointerup', 475, 135);
  assert.deepEqual([last().x, last().y, last().width, last().height], [435, 135, 65, 65]);
  key('keydown', 'z', { metaKey: true });
  assert.deepEqual(last(), original);
  assert.equal(surface.dataset.selectedId, original.id);
  key('keydown', 'i'); pointer('pointerdown', 600, 300); pointer('pointermove', 550, 400);
  key('keydown', 'Escape');
  assert.deepEqual(last(), original);
  wheel(400, 260, { ctrlKey: true, deltaY: 1500 });
  assert.ok(editor.camera.zoom < 1 / 3);
  key('keydown', 'i'); pointer('pointerdown', 400, 260); pointer('pointerup', 400, 260);
  assert.equal(last().width, 24, 'click placement always uses document units');
  assert.notEqual(last().id, original.id);
});

test('the icon inspector swaps artwork, links both dimensions, and edits solid paint per copy', (t) => {
  const { editor, surface, element, key, pointer } = setup(t);
  const last = () => editor.scene.children.at(-1);
  key('keydown', 'i'); pointer('pointerdown', 350, 200); pointer('pointerup', 350, 200);
  const chooser = element('editor-icon-source');
  assert.deepEqual(chooser.children.map((option) => option.value), [...iconIds].sort());
  chooser.value = 'pen'; emit(chooser, 'change');
  assert.equal(last().iconId, 'pen');
  assert.equal(element('editor-layers').children[0].textContent, 'pen');
  key('keydown', 'z', { metaKey: true });
  assert.equal(chooser.value, 'check');
  key('keydown', 'z', { metaKey: true, shiftKey: true });
  assert.equal(chooser.value, 'pen');
  for (const [property, value] of [['width', 38.5], ['height', 72]]) {
    const input = element(`editor-property-${property}`);
    input.focus(); input.value = String(value); emit(input, 'input'); emit(input, 'keydown', { key: 'Enter' });
    assert.deepEqual([last().x, last().y, last().width, last().height], [350, 200, value, value]);
  }
  const source = last();
  key('keydown', 'd', { metaKey: true });
  assert.equal(last().iconId, 'pen');
  assert.notEqual(source.id, last().id);
  for (const id of ['editor-property-cornerRadius', 'editor-property-fontSize', 'editor-shadow-paint', 'editor-stroke-toggle']) {
    assert.equal(element(id).hidden, true);
  }
  emit(element('editor-fill-paint'), 'click');
  assert.equal(element('editor-paint-picker-linear').hidden, true);
  emit(element('editor-color-picker-swatch-accent'), 'click');
  emit(element('editor-color-picker-done'), 'click');
  assert.equal(last().fill.type, 'solid');
  assert.notDeepEqual(last().fill, source.fill);
  const opacity = element('editor-fill-opacity');
  opacity.focus(); opacity.value = '35'; emit(opacity, 'input'); emit(opacity, 'keydown', { key: 'Enter' });
  assert.equal(last().fill.color.a, 0.35);
  assert.deepEqual(editor.scene.children.find((node) => node.id === source.id), source);
  emit(element('editor-fill-toggle'), 'click');
  assert.equal(last().fillEnabled, false);
  assert.equal(last().fill.color.a, 0.35);
  key('keydown', 'Escape');
  assert.equal(surface.dataset.selectedCount, '0');
  assert.equal(element('editor-icon-source'), undefined);
});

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

test('point text sizes to explicit lines, preserves native composition and commits each session once', (t) => {
  const { editor, element, key, pointer, surface } = setup(t);
  const textarea = () => descendants(surface).find((child) => child.tagName === 'textarea');
  const type = (value) => { textarea().value = value; emit(textarea(), 'input'); };
  key('keydown', 't');
  pointer('pointerdown', 350, 200); pointer('pointerup', 350, 200);
  assert.equal(document.activeElement, textarea());
  type('A');
  emit(textarea(), 'compositionstart');
  type('A\t字  \n\nB');
  assert.equal(emit(textarea(), 'keydown', { key: 'Escape' }).defaultPrevented, false);
  emit(textarea(), 'compositionend');
  const node = editor.scene.children.at(-1);
  assert.equal(node.type, 'text');
  assert.deepEqual([node.x, node.y], [350, 200]);
  assert.equal(node.width, 7 * node.fontSize / 2, 'tab stop and trailing spaces count towards selection width');
  assert.equal(node.height, node.fontSize * 0.7 + 2 * (node.fontSize * 1.2));
  emit(textarea(), 'keydown', { key: 'Enter', ctrlKey: true });
  assert.equal(textarea(), undefined);
  key('keydown', 'z', { metaKey: true });
  assert.equal(editor.scene.children.length, 1);
  assert.equal(element('editor-undo').disabled, true);
  key('keydown', 'z', { metaKey: true, shiftKey: true });
  assert.deepEqual(editor.scene.children.at(-1), node);

  emit(surface, 'dblclick', { clientX: 362, clientY: 211, button: 0 });
  type('temporary');
  emit(textarea(), 'keydown', { key: 'Escape' });
  assert.deepEqual(editor.scene.children.at(-1), node);
  key('keydown', 'Enter');
  type('Changed');
  textarea().blur();
  assert.equal(editor.scene.children.at(-1).text, 'Changed');
  key('keydown', 'z', { metaKey: true });
  assert.deepEqual(editor.scene.children.at(-1), node);

  key('keydown', 'Enter');
  type('');
  textarea().blur();
  assert.equal(editor.scene.children.length, 1);
  key('keydown', 'z', { metaKey: true });
  assert.deepEqual(editor.scene.children.at(-1), node, 'clearing an existing layer can be undone');
  key('keydown', 't');
  pointer('pointerdown', 500, 400); pointer('pointerup', 500, 400);
  textarea().blur();
  assert.equal(editor.scene.children.length, 2);
  assert.equal(surface.dataset.selectedId, node.id, 'an empty placement restores the previous selection');
});

test('text inspector edits size and solid fill and restores rectangle controls on selection change', (t) => {
  const { editor, element, key, pointer, surface } = setup(t);
  emit(element('editor-text-tool'), 'click');
  pointer('pointerdown', 350, 200); pointer('pointerup', 350, 200);
  const input = document.activeElement;
  input.value = 'Title';
  emit(input, 'input');
  emit(input, 'keydown', { key: 'Enter', metaKey: true });
  const original = editor.scene.children.at(-1);
  assert.equal(element('editor-property-width').hidden, false);
  assert.equal(element('editor-property-height').hidden, false);
  assert.equal(element('editor-text-sizing-auto-width').checked, true);
  for (const id of ['editor-property-cornerRadius', 'editor-stroke-toggle', 'editor-shadow-paint']) {
    assert.equal(element(id).hidden, true);
  }
  const size = element('editor-property-fontSize');
  assert.equal(size.hidden, false);
  size.focus(); size.value = String(original.fontSize * 2); emit(size, 'input'); emit(size, 'keydown', { key: 'Enter' });
  assert.equal(editor.scene.children.at(-1).width, original.width * 2);
  assert.equal(editor.scene.children.at(-1).height, original.height * 2);
  key('keydown', 'z', { ctrlKey: true });
  assert.deepEqual(editor.scene.children.at(-1), original);
  emit(element('editor-fill-paint'), 'click');
  assert.equal(element('editor-paint-picker-linear').hidden, true);
  emit(element('editor-color-picker-swatch-accent'), 'click');
  assert.notDeepEqual(editor.scene.children.at(-1).fill, original.fill);
  key('keydown', 'Escape');
  assert.deepEqual(editor.scene.children.at(-1).fill, original.fill);
  emit(element('editor-fill-toggle'), 'click');
  assert.equal(editor.scene.children.at(-1).fillEnabled, false);

  pointer('pointerdown', 170, 155, { shiftKey: true }); pointer('pointerup', 170, 155);
  assert.equal(surface.dataset.selectedCount, '2');
  key('keydown', 'd', { metaKey: true });
  assert.deepEqual(editor.scene.children.map((node) => node.type), ['rect', 'text', 'rect', 'text']);
  assert.equal(editor.scene.children.at(-1).text, 'Title');
  key('keydown', 'z', { metaKey: true });
  pointer('pointerdown', 500, 400); pointer('pointerup', 500, 400);
  pointer('pointerdown', 170, 155); pointer('pointerup', 170, 155);
  assert.equal(size.hidden, true);
  assert.equal(element('editor-property-lineHeight').hidden, true);
  assert.equal(element('editor-property-width').hidden, false);
  assert.equal(element('editor-stroke-toggle').hidden, false);
});

test('line height previews, scrubs, and returns to automatic spacing through the text inspector', (t) => {
  const { editor, element, key, pointer, surface } = setup(t);
  key('keydown', 't');
  pointer('pointerdown', 400, 220); pointer('pointerup', 400, 220);
  const input = document.activeElement;
  input.value = 'A\n\nB'; emit(input, 'input'); emit(input, 'keydown', { key: 'Enter', ctrlKey: true });
  const layer = () => editor.scene.children.at(-1);
  const original = layer();
  const field = element('editor-property-lineHeight');
  const font = element('editor-property-fontSize');
  const draft = (field, value) => { field.focus(); field.value = value; emit(field, 'input'); };
  const commit = (field) => emit(field, 'keydown', { key: 'Enter' });
  assert.equal(field.placeholder, 'Auto');
  draft(field, '32.5px');
  assert.deepEqual([layer().lineHeight, layer().height, layer().width], [32.5, original.fontSize * 0.7 + 65, original.width]);
  commit(field);
  assert.equal(field.value, '33');
  assert.ok(editor.overlay.layers.some((layer) => layer.labels.some(({ text }) => text === '33 px')));
  field.focus();
  assert.equal(field.value, '33');
  field.blur();
  assert.equal(layer().lineHeight, 32.5);
  key('keydown', 'z', { ctrlKey: true });
  assert.deepEqual(layer(), original);
  key('keydown', 'z', { ctrlKey: true, shiftKey: true });
  draft(field, '-2');
  assert.equal(field.attributes.get('aria-invalid'), 'true');
  emit(field, 'keydown', { key: 'Escape' });
  assert.equal(layer().lineHeight, 32.5);
  draft(font, '36'); commit(font);
  assert.equal(layer().height, 36 * 0.7 + 65);
  draft(field, ''); commit(field);
  assert.equal(layer().lineHeight, undefined);
  assert.equal(layer().height, 36 * 0.7 + 2 * (36 * 1.2));

  const layout = layoutPropertiesPanel(surface.clientWidth, surface.clientHeight, 0, 2, 'text');
  const { label } = layout.fields.find(({ property }) => property === 'lineHeight');
  const x = label.x + label.width / 2, y = label.y + label.height / 2;
  pointer('pointerdown', x, y); pointer('pointermove', x + 5, y); pointer('pointerup', x + 8, y);
  assert.equal(layer().lineHeight, 51.2, 'scrubbing starts at the resolved automatic spacing');
  assert.equal(field.value, '51');
  key('keydown', 'z', { ctrlKey: true });
  assert.equal(layer().lineHeight, undefined);
  draft(field, '43.2'); commit(field);
  assert.equal(layer().lineHeight, 43.2, 'an explicit value can match the current automatic spacing');
  draft(field, 'Auto'); commit(field);
  assert.equal(layer().lineHeight, undefined);
  key('keydown', 'z', { ctrlKey: true });
  assert.equal(layer().lineHeight, 43.2, 'the spacing mode is undoable even when the box dimensions match');

  const width = element('editor-property-width'), height = element('editor-property-height');
  draft(width, '100'); commit(width);
  draft(height, '8'); commit(height);
  draft(field, '4'); commit(field);
  assert.deepEqual([layer().height, layer().sizing], [8, 'fixed']);
  key('keydown', 'Enter');
  assert.equal(document.activeElement.style.lineHeight, '4px');
  const box = descendants(surface).find((child) => child.tagName === 'foreignObject');
  assert.ok(Number(box.attributes.get('y')) + Number(box.attributes.get('height')) >= 36 * 0.7 + 8,
    'the native editor covers the last baseline even when the glyphs overlap');
});

test('picking and dragging zoomed text respects a rectangle above it', (t) => {
  const { editor, key, pointer, surface, wheel } = setup(t);
  key('keydown', 't');
  pointer('pointerdown', 150, 130); pointer('pointerup', 150, 130);
  const input = document.activeElement;
  input.value = 'Layer order'; emit(input, 'input'); emit(input, 'keydown', { key: 'Enter', ctrlKey: true });
  const textId = editor.scene.children.at(-1).id;
  key('keydown', 'r');
  pointer('pointerdown', 215, 110); pointer('pointerup', 300, 195);
  const topId = editor.scene.children.at(-1).id;
  key('keydown', 'Escape');
  wheel(150, 130, { ctrlKey: true, deltaY: -220 });
  const position = (x, y) => [editor.camera.x + x * editor.camera.zoom, editor.camera.y + y * editor.camera.zoom];
  pointer('pointerdown', ...position(240, 145)); pointer('pointerup', ...position(240, 145));
  assert.equal(surface.dataset.selectedId, topId);
  key('keydown', 'Escape');
  const text = editor.scene.children[1];
  const middleY = text.y + text.height / 2;
  pointer('pointerdown', ...position(170, middleY)); pointer('pointerup', ...position(170, middleY));
  assert.equal(surface.dataset.selectedId, textId);
  pointer('pointerdown', ...position(170, middleY));
  pointer('pointerup', ...position(195, middleY + 20), { altKey: true });
  const transform = editor.scene.children[1].transform;
  assert.ok(Math.abs(transform.tx - 25) < 1e-9 && Math.abs(transform.ty - 20) < 1e-9);
  key('keydown', 'z', { metaKey: true });
  assert.equal(editor.scene.children[1].transform, undefined);
});

test('dragging the text tool previews a fixed box and groups placement and typing in history', (t) => {
  const { editor, element, key, pointer, surface } = setup(t);
  const last = () => editor.scene.children.at(-1);
  key('keydown', 't');
  pointer('pointerdown', 600, 400);
  pointer('pointermove', 480, 378);
  assert.deepEqual([last().sizing, last().x, last().y, last().width, last().height], ['fixed', 480, 378, 120, 22]);
  assert.equal(descendants(surface).some((child) => child.tagName === 'textarea'), false);
  key('keydown', 'Escape');
  assert.equal(editor.scene.children.length, 1);
  assert.equal(element('editor-undo').disabled, true);

  key('keydown', 't');
  pointer('pointerdown', 600, 400); pointer('pointerup', 480, 378);
  const input = document.activeElement;
  assert.equal(input.tagName, 'textarea');
  assert.equal(input.wrap, 'soft');
  input.value = 'One\nTwo\nThree'; emit(input, 'input');
  const box = descendants(surface).find((child) => child.tagName === 'foreignObject');
  assert.equal(Number(box.attributes.get('width')), 120);
  assert.ok(Number(box.attributes.get('height')) >= 3 * 28.8);
  emit(input, 'keydown', { key: 'Enter', metaKey: true });
  assert.deepEqual([last().width, last().height], [120, 22]);
  key('keydown', 'z', { metaKey: true });
  assert.equal(editor.scene.children.length, 1);
  assert.equal(element('editor-undo').disabled, true);
  key('keydown', 'z', { metaKey: true, shiftKey: true });
  assert.equal(last().text, 'One\nTwo\nThree');
  assert.equal(last().sizing, 'fixed');
  key('keydown', 'Escape');
  pointer('pointerdown', 490, 450); pointer('pointerup', 490, 450);
  assert.equal(surface.dataset.selectedId, last().id, 'visible overflow can be selected outside the box');

  key('keydown', 't');
  pointer('pointerdown', 700, 220); pointer('pointerup', 640, 190);
  document.activeElement.blur();
  assert.deepEqual([last().sizing, last().width, last().height, last().text], ['fixed', 60, 30, '']);
  key('keydown', 'z', { ctrlKey: true });
  assert.equal(editor.scene.children.length, 2, 'an intentionally drawn empty box is one undo step');
});

test('handles, sizing buttons and dimension fields share text box modes and undo', (t) => {
  const { editor, element, key, pointer, surface } = setup(t);
  const last = () => editor.scene.children.at(-1);
  key('keydown', 't');
  pointer('pointerdown', 400, 160); pointer('pointerup', 401, 160);
  const input = document.activeElement;
  input.value = 'Box'; emit(input, 'input'); emit(input, 'keydown', { key: 'Enter', ctrlKey: true });
  const original = last();
  assert.equal(original.sizing, 'auto-width');
  const mid = original.y + original.height / 2;
  const right = original.x + original.width;
  pointer('pointermove', right, mid, { buttons: 0 });
  const widthCursor = surface.style.cursor;
  pointer('pointermove', right + 2, mid, { buttons: 0 });
  assert.equal(surface.style.cursor, widthCursor, 'both halves of the visible side handle resize the width');
  pointer('pointerdown', right + 2, mid); pointer('pointerup', 502, mid, { altKey: true });
  assert.deepEqual([last().sizing, last().width, last().height], ['auto-height', 100, original.height]);
  assert.equal(element('editor-text-sizing-auto-height').checked, true);
  const choose = (mode) => {
    const { bounds } = layoutPropertiesPanel(surface.clientWidth, surface.clientHeight, 0, 2, 'text').sizing.find((item) => item.mode === mode);
    const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
    pointer('pointerdown', x, y); pointer('pointerup', x, y);
  };
  choose('fixed');
  assert.equal(last().sizing, 'fixed');
  key('keydown', 'z', { ctrlKey: true });
  assert.equal(last().sizing, 'auto-height', 'a mode change is undoable even with identical dimensions');
  const height = element('editor-property-height');
  height.focus(); height.value = '14'; emit(height, 'input'); emit(height, 'keydown', { key: 'Enter' });
  assert.deepEqual([last().sizing, last().width, last().height], ['fixed', 100, 14]);
  pointer('pointerdown', 400, 160); pointer('pointerup', 380, 150, { altKey: true });
  assert.deepEqual([last().x, last().y, last().width, last().height, last().fontSize], [380, 150, 120, 24, original.fontSize]);
  choose('auto-height');
  assert.deepEqual([last().width, last().height], [120, original.height]);
  choose('auto-width');
  assert.deepEqual([last().width, last().height], [original.width, original.height]);
  const width = element('editor-property-width');
  width.focus(); width.value = '145'; emit(width, 'input'); emit(width, 'keydown', { key: 'Enter' });
  assert.deepEqual([last().sizing, last().width, last().fontSize], ['auto-height', 145, original.fontSize]);
});
