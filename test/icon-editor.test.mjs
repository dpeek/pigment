import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { setMaxListeners } from 'node:events';
import { createMotion } from '../src/core/motion.ts';

register(new URL('./raster-test-loader.mjs', import.meta.url));
const { createIconEditor } = await import('../src/screens/icon-editor.ts');
const { themeColor } = await import('../src/theme.ts');
const { iconCatalog, updateIconGraphic, originalIconGraphic } = await import('../src/icons/index.ts');
const { layoutIconEditor, iconPointToScreen } = await import('../src/screens/icon-editor-layout.ts');

const fixtureGraphic = () => ({
  viewBox: { x: 0, y: 0, width: 24, height: 24 },
  shapes: [{ path: [{ type: 'move', to: { x: 3.25, y: 6.8 } },
    { type: 'cubic', control1: { x: 7, y: 5 }, control2: { x: 13, y: 9 }, to: { x: 16, y: 12 } }],
  stroke: { width: 2, cap: 'round', join: 'round' } }],
});

class ElementStub extends EventTarget {
  constructor(tagName = 'section') {
    super(); this.tagName = tagName; this.style = { setProperty(name, value) { this[name] = value; } }; this.dataset = {}; this.children = [];
    this.attributes = new Map(); this.captures = new Set(); this.clientWidth = 1000; this.clientHeight = 800;
  }
  append(child) { child.parent = this; this.children.push(child); }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  matches() { return false; }
  closest(selector) {
    const matches = selector.split(',').some((part) => {
      if (part === 'button') return this.tagName === 'button';
      if (part === 'button:not([data-path-point])') return this.tagName === 'button' && !this.dataset.pathPoint;
      if (part === '[contenteditable=true]') return this.attributes.get('contenteditable') === 'true';
      if (part.startsWith('#')) return this.id === part.slice(1);
      return this.tagName === part;
    });
    return matches ? this : this.parent?.closest(selector) ?? null;
  }
  focus() { globalThis.document.activeElement = this; this.dispatchEvent(new Event('focus')); }
  blur() {
    if (globalThis.document.activeElement === this) {
      globalThis.document.activeElement = undefined;
      this.dispatchEvent(new Event('blur'));
    }
  }
  select() { this.selectionStart = 0; this.selectionEnd = this.value?.length ?? 0; }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
  setPointerCapture(id) { this.captures.add(id); }
  hasPointerCapture(id) { return this.captures.has(id); }
  releasePointerCapture(id) {
    this.captures.delete(id);
    this.dispatchEvent(Object.assign(new Event('lostpointercapture'), { pointerId: id }));
  }
}

function descendants(element) { return element.children.flatMap((child) => [child, ...descendants(child)]); }

function setup(t, motion) {
  const globals = { Element: ElementStub, window: new EventTarget(), document: {
    body: new ElementStub('body'), createElement: (tag) => new ElementStub(tag),
  } };
  const old = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  Object.assign(globalThis, globals);
  const before = iconCatalog.select.graphic;
  const drawing = fixtureGraphic();
  updateIconGraphic('select', drawing);
  const surface = new ElementStub();
  const editor = createIconEditor(surface, () => {}, motion);
  // The screen owns many semantic controls under one abort signal, as it does in the browser.
  setMaxListeners(1000);
  editor.open('select');
  editor.setActive(true);
  void editor.overlay;
  const current = layoutIconEditor(surface.clientWidth, surface.clientHeight, drawing.viewBox);
  const anchor = iconPointToScreen(drawing.shapes[0].path[0].to, drawing.viewBox, current.artboard);
  function pointer(type, point = anchor, extra = {}) {
    surface.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), {
      clientX: point.x, clientY: point.y, pointerId: 1, button: 0, isPrimary: true, altKey: false, ...extra,
    }));
  }
  const screenPoint = (point) => iconPointToScreen(point, drawing.viewBox, current.artboard);
  function click(point = anchor, extra = {}) {
    pointer('pointerdown', point, extra);
    pointer('pointerup', point, extra);
  }
  function doubleClick(point = anchor, extra = {}) {
    click(point, { detail: 1, ...extra });
    click(point, { detail: 2, ...extra });
    pointer('dblclick', point, { detail: 2, ...extra });
  }
  function selected() {
    void editor.overlay;
    return descendants(surface).filter((child) => child.dataset.pathPoint
      && child.attributes.get('aria-pressed') === 'true').map((child) => child.dataset.pathPoint).sort();
  }
  function key(value, extra = {}, target) {
    const event = Object.assign(new Event('keydown', { cancelable: true }), {
      key: value, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, isComposing: false, ...extra,
    });
    if (target) Object.defineProperty(event, 'target', { value: target });
    window.dispatchEvent(event);
    return event;
  }
  function action(name) {
    void editor.overlay;
    const button = descendants(surface).find((child) => child.id === `icon-editor-${name}`);
    assert.ok(button && !button.disabled, `${name} is enabled`);
    button.dispatchEvent(new Event('click'));
  }
  t.after(() => {
    editor.destroy();
    updateIconGraphic('select', before);
    for (const [key, descriptor] of old) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return { surface, editor, drawing, anchor, layout: current, scale: current.scale,
    pointer, action, screenPoint, click, doubleClick, selected, key };
}

function cubicPoint(from, command, t) {
  const s = 1 - t;
  const component = (axis) => s ** 3 * from[axis] + 3 * s ** 2 * t * command.control1[axis]
    + 3 * s * t ** 2 * command.control2[axis] + t ** 3 * command.to[axis];
  return { x: component('x'), y: component('y') };
}

function nearPoint(actual, expected, tolerance = 1e-6) {
  assert.ok(Math.hypot(actual.x - expected.x, actual.y - expected.y) < tolerance,
    `${JSON.stringify(actual)} is near ${JSON.stringify(expected)}`);
}

test('a point click does not snap fractional geometry or create undo history', (t) => {
  const { editor, surface, drawing, anchor, pointer } = setup(t);
  pointer('pointerdown');
  pointer('pointerup', { x: anchor.x + 1, y: anchor.y + 1 });
  assert.equal(iconCatalog.select.graphic, drawing);
  void editor.overlay;
  assert.equal(descendants(surface).find((child) => child.id === 'icon-editor-undo').disabled, true);
  assert.equal(surface.captures.size, 0);
});

test('pointerup applies the final point without a preceding move and records one undo step', (t) => {
  const { drawing, anchor, scale, pointer, action } = setup(t);
  pointer('pointerdown');
  pointer('pointerup', { x: anchor.x + 2.2 * scale, y: anchor.y + 0.4 * scale });
  const edited = iconCatalog.select.graphic;
  assert.deepEqual(edited.shapes[0].path[0].to, { x: 5, y: 7 });
  assert.deepEqual(edited.shapes[0].path[1].control1, { x: 8.75, y: 5.2 });
  action('undo');
  assert.equal(iconCatalog.select.graphic, drawing);
  action('redo');
  assert.equal(iconCatalog.select.graphic, edited);
});

test('cancel restores geometry; leaving mid-drag commits once and keeps the icon history', (t) => {
  const { editor, drawing, anchor, scale, pointer, action } = setup(t);
  const destination = { x: anchor.x + 3 * scale, y: anchor.y };
  pointer('pointerdown');
  pointer('pointermove', destination);
  pointer('pointercancel', destination);
  assert.equal(iconCatalog.select.graphic, drawing);
  pointer('pointerdown');
  pointer('pointermove', destination);
  const edited = iconCatalog.select.graphic;
  editor.setActive(false);
  editor.open('undo');
  editor.open('select');
  editor.setActive(true);
  assert.equal(iconCatalog.select.graphic, edited);
  action('undo');
  assert.equal(iconCatalog.select.graphic, drawing);
  action('redo');
  assert.equal(iconCatalog.select.graphic, edited);
});

test('Alt bypasses unit snapping and reset remains undoable', (t) => {
  const { anchor, scale, pointer, action } = setup(t);
  pointer('pointerdown');
  pointer('pointerup', { x: anchor.x + 1.5 * scale, y: anchor.y }, { altKey: true });
  const edited = iconCatalog.select.graphic;
  assert.deepEqual(edited.shapes[0].path[0].to, { x: 4.75, y: 6.8 });
  action('reset');
  assert.equal(iconCatalog.select.graphic, originalIconGraphic('select'));
  action('undo');
  assert.equal(iconCatalog.select.graphic, edited);
});

test('floating toolbar padding and actions preserve point selection and never start point edits', (t) => {
  const { surface, editor, drawing, anchor, layout, pointer } = setup(t);
  pointer('pointerdown', anchor);
  pointer('pointerup', anchor);
  void editor.overlay;
  const selected = () => descendants(surface).filter((child) => child.dataset.pathPoint
    && child.attributes.get('aria-pressed') === 'true').map((child) => child.dataset.pathPoint);
  const originalSelection = selected();
  assert.equal(originalSelection.length, 1);
  const padding = { x: layout.toolbar.panel.x + 2, y: layout.toolbar.panel.y + 2 };
  pointer('pointerdown', padding);
  pointer('pointerup', padding);
  const snap = layout.toolbar.buttons.find((button) => button.action === 'snap');
  const target = { x: snap.x + snap.width / 2, y: snap.y + snap.height / 2 };
  pointer('pointerdown', target);
  pointer('pointerup', target);
  void editor.overlay;
  assert.deepEqual(selected(), originalSelection);
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.equal(descendants(surface).find((child) => child.id === 'icon-editor-snap').attributes.get('aria-pressed'), 'false');
  assert.equal(surface.captures.size, 0);
  pointer('pointerdown', padding);
  editor.setActive(false);
  assert.equal(surface.captures.size, 0, 'leaving the screen releases a press on toolbar padding');
  editor.setActive(true);
  pointer('pointerdown', target, { pointerId: 2 });
  pointer('pointerup', target, { pointerId: 2 });
  void editor.overlay;
  assert.equal(descendants(surface).find((child) => child.id === 'icon-editor-snap').attributes.get('aria-pressed'), 'true');
  assert.deepEqual(selected(), originalSelection);
});

test('toolbar hover retargets into a press from the displayed color and releases motion on screen exit', (t) => {
  let now = 0, requests = 0;
  const motion = createMotion(() => requests++, () => now);
  const { editor, layout, pointer } = setup(t, motion);
  const bounds = layout.toolbar.buttons.find((button) => button.action === 'pen');
  const target = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  const fill = () => editor.overlay.layers.flatMap((layer) => layer.rectangles)
    .find((rect) => rect.id === 'icon-editor-toolbar-pen').fill.color;
  const surfaceColor = themeColor('surface');
  assert.deepEqual(fill(), surfaceColor);
  pointer('pointermove', target);
  assert.deepEqual(fill(), surfaceColor);
  motion.sample(now = 20);
  const hovered = { ...fill() };
  assert.ok(hovered.r > surfaceColor.r && hovered.r < themeColor('hover').r);
  pointer('pointerdown', target);
  assert.deepEqual(fill(), hovered);
  motion.sample(now = 35);
  assert.ok(fill().r > hovered.r && fill().r < themeColor('pressed').r);

  editor.setActive(false);
  requests = 0;
  motion.sample(now = 55);
  assert.equal(requests, 0);
  editor.setActive(true);
  assert.deepEqual(fill(), surfaceColor);
});

test('focused toolbar buttons show a held keyboard press and leave activation to the native click', (t) => {
  const { editor, surface, key } = setup(t);
  const pen = descendants(surface).find((button) => button.id === 'icon-editor-pen');
  const fill = () => editor.overlay.layers.flatMap((layer) => layer.rectangles)
    .find((rect) => rect.id === 'icon-editor-toolbar-pen').fill.color;
  const send = (type, key) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { key });
    pen.dispatchEvent(event);
    assert.equal(event.defaultPrevented, false);
  };
  for (const activation of [' ', 'Enter']) {
    pen.focus();
    send('keydown', activation);
    assert.deepEqual(fill(), themeColor('pressed'));
    assert.equal(pen.attributes.get('aria-pressed'), 'false');
    send('keyup', activation);
    assert.deepEqual(fill(), themeColor('surface'));
    send('keydown', activation);
    key('Escape');
    assert.deepEqual(fill(), themeColor('surface'));
    send('keydown', activation);
    pen.blur();
    assert.deepEqual(fill(), themeColor('surface'));
  }
  pen.dispatchEvent(new Event('click'));
  assert.deepEqual(fill(), themeColor('accent'));
  assert.equal(pen.attributes.get('aria-pressed'), 'true');
});

test('Shift-click toggles anchors, a selected anchor retains the group, and handles select independently', (t) => {
  const { surface, drawing, click, selected, screenPoint } = setup(t);
  const end = screenPoint(drawing.shapes[0].path[1].to);
  click();
  click(end, { shiftKey: true });
  assert.deepEqual(selected(), ['0:0:to', '0:1:to']);
  click();
  assert.deepEqual(selected(), ['0:0:to', '0:1:to'], 'clicking a selected anchor preserves the group');
  click(end, { shiftKey: true });
  assert.deepEqual(selected(), ['0:0:to']);
  click(end);
  assert.deepEqual(selected(), ['0:1:to'], 'an unselected anchor replaces the selection');
  click(screenPoint(drawing.shapes[0].path[1].control2), { shiftKey: true });
  assert.deepEqual(selected(), ['0:1:control2'], 'a handle stays independently editable');
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.equal(descendants(surface).find((child) => child.id === 'icon-editor-undo').disabled, true);
});

test('marquee selects anchors only, supports reverse drags and adds anchors with Shift', (t) => {
  const { drawing, click, selected, screenPoint, pointer } = setup(t);
  click();
  pointer('pointerdown', screenPoint({ x: 17, y: 13 }), { shiftKey: true });
  pointer('pointerup', screenPoint({ x: 15, y: 11 }), { shiftKey: true });
  assert.deepEqual(selected(), ['0:0:to', '0:1:to'], 'Shift-marquee adds to the previous selection');
  pointer('pointerdown', screenPoint({ x: 2, y: 4 }));
  pointer('pointerup', screenPoint({ x: 17, y: 13 }));
  assert.deepEqual(selected(), ['0:0:to', '0:1:to'], 'enclosed curve handles are excluded');
  pointer('pointerdown', screenPoint({ x: 4, y: 8 }));
  pointer('pointerup', screenPoint({ x: 2, y: 6 }));
  assert.deepEqual(selected(), ['0:0:to'], 'plain marquee replaces the previous selection');
  click(screenPoint({ x: 20, y: 20 }), { shiftKey: true });
  assert.deepEqual(selected(), ['0:0:to'], 'Shift-clicking empty space retains the selection');
  click(screenPoint({ x: 20, y: 20 }));
  assert.deepEqual(selected(), []);
  assert.equal(iconCatalog.select.graphic, drawing);
});

test('cancelled marquees restore the previous selection and never add undo history', (t) => {
  const { surface, drawing, click, selected, screenPoint, pointer, key } = setup(t);
  click();
  for (const cancel of ['pointercancel', 'Escape']) {
    pointer('pointerdown', screenPoint({ x: 15, y: 11 }));
    pointer('pointermove', screenPoint({ x: 17, y: 13 }));
    assert.deepEqual(selected(), ['0:1:to']);
    if (cancel === 'Escape') key('Escape');
    else pointer(cancel, screenPoint({ x: 17, y: 13 }));
    assert.deepEqual(selected(), ['0:0:to']);
    assert.equal(surface.captures.size, 0);
  }
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.equal(descendants(surface).find((child) => child.id === 'icon-editor-undo').disabled, true);
});

test('group dragging uses one snapped delta, preserves relative spacing and commits the final pointerup once', (t) => {
  const { surface, drawing, anchor, scale, click, selected, screenPoint, pointer, action } = setup(t);
  click();
  click(screenPoint(drawing.shapes[0].path[1].to), { shiftKey: true });
  pointer('pointerdown', anchor);
  pointer('pointermove', { x: anchor.x + scale, y: anchor.y });
  pointer('pointerup', { x: anchor.x + 2.2 * scale, y: anchor.y + 0.4 * scale });
  const edited = iconCatalog.select.graphic;
  assert.deepEqual(edited.shapes[0].path[0].to, { x: 5, y: 7 });
  assert.deepEqual(edited.shapes[0].path[1].to, { x: 17.75, y: 12.2 });
  assert.deepEqual(edited.shapes[0].path[1].control1, { x: 8.75, y: 5.2 });
  assert.deepEqual(edited.shapes[0].path[1].control2, { x: 14.75, y: 9.2 });
  assert.deepEqual(selected(), ['0:0:to', '0:1:to']);
  assert.equal(surface.captures.size, 0);
  action('undo');
  assert.equal(iconCatalog.select.graphic, drawing);
  void selected();
  assert.equal(descendants(surface).find((child) => child.id === 'icon-editor-undo').disabled, true);
  action('redo');
  assert.equal(iconCatalog.select.graphic, edited);
});

test('group dragging bypasses snapping with Alt and cancelling restores every point', (t) => {
  const { drawing, anchor, scale, click, selected, screenPoint, pointer, key } = setup(t);
  click();
  click(screenPoint(drawing.shapes[0].path[1].to), { shiftKey: true });
  pointer('pointerdown', anchor);
  pointer('pointermove', { x: anchor.x + 1.5 * scale, y: anchor.y }, { altKey: true });
  assert.deepEqual(iconCatalog.select.graphic.shapes[0].path[0].to, { x: 4.75, y: 6.8 });
  assert.deepEqual(iconCatalog.select.graphic.shapes[0].path[1].to, { x: 17.5, y: 12 });
  key('Escape');
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.deepEqual(selected(), ['0:0:to', '0:1:to']);
});

test('a coincident handle does not steal a group drag from its selected anchor', (t) => {
  const { drawing, anchor, scale, click, selected, screenPoint, pointer, action } = setup(t);
  const collapsed = structuredClone(drawing);
  collapsed.shapes[0].path[1].control1 = { ...collapsed.shapes[0].path[0].to };
  updateIconGraphic('select', collapsed);
  const end = screenPoint(collapsed.shapes[0].path[1].to);
  click();
  click(end, { shiftKey: true });
  assert.deepEqual(selected(), ['0:0:to', '0:1:to']);
  pointer('pointerdown', anchor);
  pointer('pointerup', { x: anchor.x + 1.5 * scale, y: anchor.y }, { altKey: true });
  const path = iconCatalog.select.graphic.shapes[0].path;
  assert.deepEqual(path[0].to, { x: 4.75, y: 6.8 });
  assert.deepEqual(path[1].control1, path[0].to);
  assert.deepEqual(path[1].to, { x: 17.5, y: 12 });
  assert.deepEqual(selected(), ['0:0:to', '0:1:to']);

  action('undo');
  click(end, { shiftKey: true });
  assert.deepEqual(selected(), ['0:0:to']);
  click();
  assert.deepEqual(selected(), ['0:1:control1'], 'the coincident handle remains editable with a single anchor selected');
});

test('arrow keys nudge all selected anchors and attached controls with normal, coarse and fine steps', (t) => {
  const { drawing, click, screenPoint, key, action } = setup(t);
  click();
  click(screenPoint(drawing.shapes[0].path[1].to), { shiftKey: true });
  const base = drawing.shapes[0].path;
  const cases = [
    ['ArrowRight', {}, { x: 1, y: 0 }],
    ['ArrowUp', { shiftKey: true }, { x: 0, y: -10 }],
    ['ArrowLeft', { altKey: true }, { x: -0.1, y: 0 }],
  ];
  for (const [name, modifiers, delta] of cases) {
    key(name, modifiers);
    const path = iconCatalog.select.graphic.shapes[0].path;
    for (const [index, part] of [[0, 'to'], [1, 'to'], [1, 'control1'], [1, 'control2']]) {
      assert.deepEqual(path[index][part], { x: base[index][part].x + delta.x, y: base[index][part].y + delta.y });
    }
    action('undo');
    assert.equal(iconCatalog.select.graphic, drawing);
  }
  action('snap');
  key('ArrowDown');
  assert.deepEqual(iconCatalog.select.graphic.shapes[0].path[0].to, { x: 3.25, y: 6.8 + 0.1 });
  assert.deepEqual(iconCatalog.select.graphic.shapes[0].path[1].to, { x: 16, y: 12.1 });
});

test('double-click splits a curve without grid snapping and undo restores geometry and selection', (t) => {
  const { surface, drawing, screenPoint, click, doubleClick, selected, action } = setup(t);
  const original = drawing.shapes[0].path;
  const midpoint = cubicPoint(original[0].to, original[1], 0.5);
  click(screenPoint(original[1].to));
  doubleClick(screenPoint(midpoint));
  const edited = iconCatalog.select.graphic;
  const path = edited.shapes[0].path;
  assert.equal(path.length, 3);
  assert.equal(path[1].type, 'cubic');
  assert.equal(path[2].type, 'cubic');
  nearPoint(path[1].to, midpoint);
  assert.notEqual(path[1].to.x, Math.round(path[1].to.x), 'insertion preserves the fractional curve position while snapping is enabled');
  assert.deepEqual(selected(), ['0:1:to']);
  for (const u of [0, 0.1, 0.3, 0.5, 0.7, 0.9, 1]) {
    const split = u <= 0.5 ? cubicPoint(path[0].to, path[1], u * 2)
      : cubicPoint(path[1].to, path[2], (u - 0.5) * 2);
    nearPoint(split, cubicPoint(original[0].to, original[1], u));
  }
  assert.equal(surface.captures.size, 0);
  action('undo');
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.deepEqual(selected(), [], 'the removed inserted anchor must not become the old endpoint at the same command index');
  assert.equal(descendants(surface).find((child) => child.id === 'icon-editor-undo').disabled, true, 'insertion is one undo step');
  action('redo');
  assert.equal(iconCatalog.select.graphic, edited);
  assert.deepEqual(selected(), ['0:1:to']);
  doubleClick(screenPoint(path[1].to));
  assert.equal(iconCatalog.select.graphic, edited, 'double-clicking the new anchor does not insert another point');
});

test('insertion projects to a line within a fixed screen radius and ignores farther clicks', (t) => {
  const { drawing, doubleClick, screenPoint, selected, action } = setup(t);
  const lineGraphic = { ...drawing, shapes: [{ ...drawing.shapes[0], path: [
    { type: 'move', to: { x: 2, y: 10 } }, { type: 'line', to: { x: 22, y: 10 } },
  ] }] };
  updateIconGraphic('select', lineGraphic);
  const midpoint = screenPoint({ x: 12, y: 10 });
  doubleClick({ x: midpoint.x, y: midpoint.y + 8 });
  assert.equal(iconCatalog.select.graphic, lineGraphic);
  doubleClick({ x: midpoint.x, y: midpoint.y + 6 });
  const edited = iconCatalog.select.graphic;
  assert.equal(edited.shapes[0].path.length, 3);
  nearPoint(edited.shapes[0].path[1].to, { x: 12, y: 10 });
  assert.deepEqual(selected(), ['0:1:to']);
  action('undo');
  assert.equal(iconCatalog.select.graphic, lineGraphic);
});

test('double-clicks on anchors, handles, empty space, chrome or inactive screens do not insert', (t) => {
  const { editor, surface, drawing, layout, screenPoint, click, doubleClick, pointer } = setup(t);
  doubleClick();
  assert.equal(iconCatalog.select.graphic, drawing);
  click();
  doubleClick(screenPoint(drawing.shapes[0].path[1].control1));
  assert.equal(iconCatalog.select.graphic, drawing);
  doubleClick(screenPoint({ x: 21, y: 21 }));
  assert.equal(iconCatalog.select.graphic, drawing);
  pointer('dblclick', { x: layout.previewTile.bounds.x + 12, y: layout.previewTile.bounds.y + 12 });
  pointer('dblclick', { x: layout.toolbar.panel.x + 2, y: layout.toolbar.panel.y + 2 });
  assert.equal(iconCatalog.select.graphic, drawing);
  void editor.overlay;
  assert.equal(descendants(surface).find((child) => child.id === 'icon-editor-undo').disabled, true);
  editor.setActive(false);
  doubleClick(screenPoint(cubicPoint(drawing.shapes[0].path[0].to, drawing.shapes[0].path[1], 0.5)));
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.equal(surface.captures.size, 0);
});

test('a visible handle on the curve takes priority over inserting a new anchor', (t) => {
  const { drawing, screenPoint, click, doubleClick, selected } = setup(t);
  const straightCubic = { ...drawing, shapes: [{ ...drawing.shapes[0], path: [
    { type: 'move', to: { x: 2, y: 10 } },
    { type: 'cubic', control1: { x: 8, y: 10 }, control2: { x: 16, y: 10 }, to: { x: 22, y: 10 } },
  ] }] };
  updateIconGraphic('select', straightCubic);
  click(screenPoint({ x: 2, y: 10 }));
  doubleClick(screenPoint({ x: 8, y: 10 }));
  assert.equal(iconCatalog.select.graphic, straightCubic);
  assert.deepEqual(selected(), ['0:1:control1']);
});

test('Delete reconnects selected anchors in one undo step and restores their selection on undo', (t) => {
  const { editor, surface, drawing, screenPoint, click, selected, key, action } = setup(t);
  const path = [
    { type: 'move', to: { x: 2, y: 8 } },
    { type: 'line', to: { x: 7, y: 8 } },
    { type: 'line', to: { x: 12, y: 12 } },
    { type: 'line', to: { x: 20, y: 12 } },
    { type: 'move', to: { x: 2, y: 20 } },
    { type: 'line', to: { x: 8, y: 20 } },
  ];
  const original = { ...drawing, shapes: [{ ...drawing.shapes[0], path }] };
  updateIconGraphic('select', original);
  click(screenPoint(path[1].to));
  click(screenPoint(path[2].to), { shiftKey: true });
  assert.deepEqual(selected(), ['0:1:to', '0:2:to']);
  assert.equal(key('Delete').defaultPrevented, true);
  const edited = iconCatalog.select.graphic;
  assert.deepEqual(edited.shapes[0].path, [path[0], path[3], path[4], path[5]]);
  assert.deepEqual(selected(), []);
  action('undo');
  assert.equal(iconCatalog.select.graphic, original);
  assert.deepEqual(selected(), ['0:1:to', '0:2:to']);
  void editor.overlay;
  assert.equal(descendants(surface).find((child) => child.id === 'icon-editor-undo').disabled, true);
  action('redo');
  assert.equal(iconCatalog.select.graphic, edited);
  assert.deepEqual(selected(), []);
});

test('the delete toolbar button is disabled without anchors and its canvas hit area deletes the selection', (t) => {
  const { editor, surface, drawing, layout, screenPoint, click, selected, action } = setup(t);
  const button = () => descendants(surface).find((child) => child.id === 'icon-editor-delete');
  assert.ok(button(), 'delete is present in the toolbar');
  assert.equal(button().disabled, true);
  const bounds = layout.toolbar.buttons.find((item) => item.action === 'delete');
  assert.ok(bounds);
  const target = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  click(target);
  assert.equal(iconCatalog.select.graphic, drawing);
  click(screenPoint(drawing.shapes[0].path[1].to));
  void editor.overlay;
  assert.equal(button().disabled, false);
  assert.equal(button().attributes.get('aria-label'), 'Delete anchors');
  click(target);
  assert.deepEqual(iconCatalog.select.graphic.shapes[0].path, [drawing.shapes[0].path[0]]);
  assert.deepEqual(selected(), []);
  assert.equal(button().disabled, true);
  assert.equal(surface.captures.size, 0);
  action('undo');
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.deepEqual(selected(), ['0:1:to']);
});

test('deleting all anchors leaves an editable empty icon and reset remains undoable', (t) => {
  const { drawing, screenPoint, click, selected, key, action } = setup(t);
  click();
  click(screenPoint(drawing.shapes[0].path[1].to), { shiftKey: true });
  key('Backspace');
  const empty = iconCatalog.select.graphic;
  assert.deepEqual(empty.shapes[0].path, []);
  assert.deepEqual(selected(), []);
  action('reset');
  assert.equal(iconCatalog.select.graphic, originalIconGraphic('select'));
  action('undo');
  assert.equal(iconCatalog.select.graphic, empty);
  assert.deepEqual(selected(), []);
  action('undo');
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.deepEqual(selected(), ['0:0:to', '0:1:to']);
  action('redo');
  assert.equal(iconCatalog.select.graphic, empty);
});

test('deletion ignores handles, empty selection, active gestures, editable targets and inactive screens', (t) => {
  const { surface, editor, drawing, anchor, screenPoint, click, selected, pointer, key } = setup(t);
  key('Delete');
  assert.equal(iconCatalog.select.graphic, drawing);
  click();
  click(screenPoint(drawing.shapes[0].path[1].control1));
  assert.deepEqual(selected(), ['0:1:control1']);
  key('Delete');
  key('Backspace');
  assert.equal(iconCatalog.select.graphic, drawing);
  void editor.overlay;
  assert.equal(descendants(surface).find((child) => child.id === 'icon-editor-delete').disabled, true);

  click(anchor);
  pointer('pointerdown', anchor);
  key('Delete');
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.equal(surface.captures.size, 1, 'keyboard deletion must not end an active gesture');
  pointer('pointerup', anchor);
  const editable = new ElementStub('div');
  editable.setAttribute('contenteditable', 'true');
  const dock = new ElementStub('nav');
  dock.id = 'screen-navigation';
  const toolbarButton = descendants(surface).find((child) => child.id === 'icon-editor-reset');
  for (const target of [new ElementStub('input'), new ElementStub('textarea'), editable, dock, toolbarButton]) {
    assert.equal(key('Backspace', {}, target).defaultPrevented, false);
    assert.equal(iconCatalog.select.graphic, drawing);
  }
  editor.setActive(false);
  key('Delete');
  assert.equal(iconCatalog.select.graphic, drawing);
  editor.setActive(true);
  void editor.overlay;
  assert.equal(descendants(surface).find((child) => child.id === 'icon-editor-undo').disabled, true);
});

test('Backspace on a focused semantic point deletes the anchor and promotes the surviving endpoint', (t) => {
  const { surface, drawing, click, selected, key, action } = setup(t);
  click();
  void selected();
  const pointButton = descendants(surface).find((child) => child.dataset.pathPoint === '0:0:to');
  pointButton.focus();
  assert.equal(key('Backspace', {}, pointButton).defaultPrevented, true);
  assert.deepEqual(iconCatalog.select.graphic.shapes[0].path,
    [{ type: 'move', to: drawing.shapes[0].path[1].to }]);
  assert.deepEqual(selected(), []);
  action('undo');
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.deepEqual(selected(), ['0:0:to']);
});

function pairedHandlesGraphic(drawing) {
  return { ...drawing, shapes: [{ ...drawing.shapes[0], path: [
    { type: 'move', to: { x: 3, y: 12 } },
    { type: 'cubic', control1: { x: 5, y: 12 }, control2: { x: 8, y: 12 }, to: { x: 12, y: 12 } },
    { type: 'cubic', control1: { x: 16, y: 12 }, control2: { x: 18, y: 12 }, to: { x: 21, y: 12 } },
  ] }] };
}

test('handle modes are contextual and mode-only changes survive selection changes and undo', (t) => {
  const { editor, surface, drawing, screenPoint, click, action, key } = setup(t);
  const button = (mode) => descendants(surface).find((child) => child.id === `icon-editor-handles-${mode}`);
  assert.equal(button('free').hidden, true);
  const original = pairedHandlesGraphic(drawing);
  updateIconGraphic('select', original);
  click(screenPoint({ x: 12, y: 12 }));
  void editor.overlay;
  assert.equal(button('free').hidden, false);
  assert.equal(button('free').attributes.get('aria-pressed'), 'true');
  action('handles-mirrored');
  const mirrored = iconCatalog.select.graphic;
  assert.equal(mirrored.shapes[0].path[1].handleMode, 'mirrored');
  assert.deepEqual(mirrored.shapes[0].path[1].control2, original.shapes[0].path[1].control2);
  assert.deepEqual(mirrored.shapes[0].path[2].control1, original.shapes[0].path[2].control1);
  action('undo');
  assert.equal(iconCatalog.select.graphic, original, 'metadata-only mode changes create undo history');
  action('redo');
  assert.equal(iconCatalog.select.graphic, mirrored);
  key('Escape');
  void editor.overlay;
  assert.equal(button('mirrored').hidden, true);
  click(screenPoint({ x: 12, y: 12 }));
  void editor.overlay;
  assert.equal(button('mirrored').attributes.get('aria-pressed'), 'true');
  action('handles-mirrored');
  action('undo');
  assert.equal(iconCatalog.select.graphic, original, 'reapplying the same mode does not create an undo step');
});

test('mirrored handle dragging and nudging keep the opposite handle paired and cancel cleanly', (t) => {
  const { drawing, screenPoint, click, pointer, key, action } = setup(t);
  updateIconGraphic('select', pairedHandlesGraphic(drawing));
  click(screenPoint({ x: 12, y: 12 }));
  action('handles-mirrored');
  const before = iconCatalog.select.graphic;
  pointer('pointerdown', screenPoint({ x: 8, y: 12 }));
  pointer('pointermove', screenPoint({ x: 7, y: 9 }));
  key('Escape');
  assert.equal(iconCatalog.select.graphic, before);
  pointer('pointerdown', screenPoint({ x: 8, y: 12 }));
  pointer('pointerup', screenPoint({ x: 7, y: 9 }));
  const edited = iconCatalog.select.graphic;
  assert.deepEqual(edited.shapes[0].path[1].control2, { x: 7, y: 9 });
  assert.deepEqual(edited.shapes[0].path[2].control1, { x: 17, y: 15 });
  key('ArrowRight');
  assert.deepEqual(iconCatalog.select.graphic.shapes[0].path[1].control2, { x: 8, y: 9 });
  assert.deepEqual(iconCatalog.select.graphic.shapes[0].path[2].control1, { x: 16, y: 15 });
  action('undo');
  assert.equal(iconCatalog.select.graphic, edited);
  action('undo');
  assert.equal(iconCatalog.select.graphic, before);
});

test('aligned mode preserves opposite handle length and free mode releases the pair', (t) => {
  const { editor, drawing, screenPoint, click, pointer } = setup(t);
  updateIconGraphic('select', pairedHandlesGraphic(drawing));
  click(screenPoint({ x: 12, y: 12 }));
  void editor.overlay;
  const current = layoutIconEditor(1000, 800, drawing.viewBox, true);
  const toolbarClick = (action) => {
    const button = current.toolbar.buttons.find((item) => item.action === action);
    click({ x: button.x + button.width / 2, y: button.y + button.height / 2 });
  };
  toolbarClick('handles-aligned');
  pointer('pointerdown', screenPoint({ x: 8, y: 12 }));
  pointer('pointerup', screenPoint({ x: 12, y: 6 }));
  let path = iconCatalog.select.graphic.shapes[0].path;
  assert.equal(path[1].handleMode, 'aligned');
  nearPoint(path[2].control1, { x: 12, y: 16 });
  toolbarClick('handles-free');
  pointer('pointerdown', screenPoint({ x: 12, y: 6 }));
  pointer('pointerup', screenPoint({ x: 9, y: 9 }));
  path = iconCatalog.select.graphic.shapes[0].path;
  assert.equal(path[1].handleMode, 'free');
  nearPoint(path[1].control2, { x: 9, y: 9 });
  nearPoint(path[2].control1, { x: 12, y: 16 });
});

test('the pen appends one open stroked path only when finished and records one undo step', (t) => {
  const { editor, surface, drawing, screenPoint, click, key, action, selected } = setup(t);
  action('pen');
  click(screenPoint({ x: 3, y: 17 }));
  click(screenPoint({ x: 9, y: 19 }));
  click(screenPoint({ x: 17, y: 17 }));
  assert.equal(iconCatalog.select.graphic, drawing, 'an unfinished path is only a preview');
  key('Enter');
  const edited = iconCatalog.select.graphic;
  assert.equal(edited.shapes.length, drawing.shapes.length + 1);
  assert.equal(edited.shapes[0], drawing.shapes[0]);
  const shape = edited.shapes[1];
  assert.deepEqual(shape.path.map((command) => command.type), ['move', 'line', 'line']);
  assert.deepEqual(shape.path.map((command) => command.to), [{ x: 3, y: 17 }, { x: 9, y: 19 }, { x: 17, y: 17 }]);
  assert.equal(shape.fill, undefined);
  assert.deepEqual(shape.stroke, { width: 2, cap: 'round', join: 'round' });
  assert.deepEqual(selected(), ['1:0:to', '1:1:to', '1:2:to']);
  assert.equal(descendants(surface).find((child) => child.id === 'icon-editor-select').attributes.get('aria-pressed'), 'true');
  assert.equal(surface.captures.size, 0);
  action('undo');
  assert.equal(iconCatalog.select.graphic, drawing);
  void editor.overlay;
  assert.equal(descendants(surface).find((child) => child.id === 'icon-editor-undo').disabled, true);
  action('redo');
  assert.equal(iconCatalog.select.graphic, edited);
  assert.deepEqual(selected(), ['1:0:to', '1:1:to', '1:2:to']);
});

test('pen dragging creates mirrored curve handles and pointerup supplies the final handle position', (t) => {
  const { drawing, screenPoint, click, pointer, key, action } = setup(t);
  action('pen');
  click(screenPoint({ x: 4, y: 16 }));
  pointer('pointerdown', screenPoint({ x: 12, y: 10 }));
  pointer('pointerup', screenPoint({ x: 14, y: 6 }));
  click(screenPoint({ x: 20, y: 16 }));
  key('Enter');
  const path = iconCatalog.select.graphic.shapes[drawing.shapes.length].path;
  assert.equal(path[1].type, 'cubic');
  nearPoint(path[1].control1, { x: 4, y: 16 });
  nearPoint(path[1].control2, { x: 10, y: 14 });
  nearPoint(path[1].to, { x: 12, y: 10 });
  assert.equal(path[1].handleMode, 'mirrored');
  assert.equal(path[2].type, 'cubic');
  nearPoint(path[2].control1, { x: 14, y: 6 });
  nearPoint(path[2].control2, { x: 20, y: 16 });
});

test('clicking the pen start closes a contour without adding an extra corner', (t) => {
  const { drawing, screenPoint, click, action, selected } = setup(t);
  action('pen');
  const start = screenPoint({ x: 4, y: 16 });
  click(start);
  click(screenPoint({ x: 12, y: 19 }));
  click(screenPoint({ x: 20, y: 16 }));
  click({ x: start.x + 4, y: start.y + 2 });
  const edited = iconCatalog.select.graphic;
  assert.equal(edited.shapes.length, drawing.shapes.length + 1);
  assert.deepEqual(edited.shapes[1].path.map((command) => command.type), ['move', 'line', 'line', 'close']);
  assert.deepEqual(selected(), ['1:0:to', '1:1:to', '1:2:to']);
  action('undo');
  assert.equal(iconCatalog.select.graphic, drawing);
});

test('pen Escape discards the whole draft, pointer cancellation discards only the active anchor', (t) => {
  const { editor, surface, drawing, screenPoint, click, pointer, key, action } = setup(t);
  action('pen');
  click(screenPoint({ x: 4, y: 16 }));
  click(screenPoint({ x: 12, y: 19 }));
  key('Escape');
  assert.equal(iconCatalog.select.graphic, drawing);
  void editor.overlay;
  assert.equal(descendants(surface).find((child) => child.id === 'icon-editor-undo').disabled, true);

  action('pen');
  click(screenPoint({ x: 4, y: 16 }));
  pointer('pointerdown', screenPoint({ x: 12, y: 19 }));
  pointer('pointermove', screenPoint({ x: 16, y: 18 }));
  pointer('pointercancel', screenPoint({ x: 16, y: 18 }));
  assert.equal(surface.captures.size, 0);
  click(screenPoint({ x: 20, y: 16 }));
  key('Enter');
  assert.deepEqual(iconCatalog.select.graphic.shapes[1].path.map((command) => command.to),
    [{ x: 4, y: 16 }, { x: 20, y: 16 }]);
});

test('pen snapping and Alt bypass use icon coordinates while single points do not commit', (t) => {
  const { editor, surface, drawing, screenPoint, click, key, action } = setup(t);
  action('pen');
  click(screenPoint({ x: 4.3, y: 16.2 }));
  key('Enter');
  assert.equal(iconCatalog.select.graphic, drawing);
  void editor.overlay;
  assert.equal(descendants(surface).find((child) => child.id === 'icon-editor-undo').disabled, true);

  action('pen');
  click(screenPoint({ x: 4.3, y: 16.2 }));
  click(screenPoint({ x: 16.25, y: 18.75 }), { altKey: true });
  key('Enter');
  const path = iconCatalog.select.graphic.shapes[1].path;
  nearPoint(path[0].to, { x: 4, y: 16 });
  nearPoint(path[1].to, { x: 16.25, y: 18.75 });
});

test('Select finishes an open pen path while switching screens cancels an unfinished draft', (t) => {
  const { editor, drawing, screenPoint, click, key, action } = setup(t);
  action('pen');
  click(screenPoint({ x: 4, y: 16 }));
  click(screenPoint({ x: 20, y: 16 }));
  action('select');
  const edited = iconCatalog.select.graphic;
  assert.equal(edited.shapes.length, drawing.shapes.length + 1);
  action('undo');
  assert.equal(iconCatalog.select.graphic, drawing);

  key('p');
  click(screenPoint({ x: 4, y: 16 }));
  click(screenPoint({ x: 20, y: 16 }));
  editor.setActive(false);
  editor.setActive(true);
  key('Enter');
  assert.equal(iconCatalog.select.graphic, drawing);
  action('pen');
  click(screenPoint({ x: 4, y: 16 }));
  click(screenPoint({ x: 20, y: 16 }));
  editor.open('undo');
  editor.open('select');
  key('Enter');
  assert.equal(iconCatalog.select.graphic, drawing);
});

function appearanceControl(surface, id) {
  return [...descendants(surface), ...descendants(document.body)].find((child) => child.id === id);
}

function inputKey(input, key) {
  input.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), {
    key, isComposing: false, keyCode: 0,
  }));
}

test('appearance toggles target the selected anchor path and retain its disabled fill and stroke', (t) => {
  const { editor, surface, drawing, click, action } = setup(t);
  const original = { ...drawing, shapes: [
    { ...drawing.shapes[0], fill: 'evenodd', stroke: { width: 3.5, cap: 'butt', join: 'miter', miterLimit: 4 } },
    { path: [{ type: 'move', to: { x: 3, y: 18 } }, { type: 'line', to: { x: 17, y: 18 } }],
      fill: 'nonzero', stroke: { width: 7, cap: 'square', join: 'bevel' } },
  ] };
  updateIconGraphic('select', original);
  click();
  const toggle = (id) => {
    void editor.overlay;
    const button = appearanceControl(surface, id);
    assert.ok(button && !button.disabled && !button.hidden, `${id} is editable`);
    button.dispatchEvent(new Event('click'));
  };
  toggle('icon-path-fill');
  assert.equal(iconCatalog.select.graphic.shapes[0].fill, undefined);
  assert.equal(iconCatalog.select.graphic.shapes[0].disabledFill, 'evenodd');
  assert.equal(iconCatalog.select.graphic.shapes[1], original.shapes[1]);
  toggle('icon-path-fill');
  assert.equal(iconCatalog.select.graphic.shapes[0].fill, 'evenodd');
  toggle('icon-path-stroke');
  assert.equal(iconCatalog.select.graphic.shapes[0].stroke, undefined);
  assert.deepEqual(iconCatalog.select.graphic.shapes[0].disabledStroke, original.shapes[0].stroke);
  toggle('icon-path-stroke');
  assert.deepEqual(iconCatalog.select.graphic.shapes[0].stroke, original.shapes[0].stroke);
  assert.equal(iconCatalog.select.graphic.shapes[1], original.shapes[1]);
  action('undo');
  assert.equal(iconCatalog.select.graphic.shapes[0].stroke, undefined);
  action('redo');
  assert.deepEqual(iconCatalog.select.graphic.shapes[0].stroke, original.shapes[0].stroke);
});

test('the path stroke-width input previews decimals, cancels and commits as a single undo step', (t) => {
  const { editor, surface, drawing, click, action } = setup(t);
  click();
  void editor.overlay;
  const input = appearanceControl(surface, 'icon-path-stroke-width');
  assert.ok(input && !input.disabled && !input.hidden);
  input.focus();
  input.value = '4.5';
  input.dispatchEvent(new Event('input'));
  assert.equal(iconCatalog.select.graphic.shapes[0].stroke.width, 4.5);
  inputKey(input, 'Escape');
  assert.equal(iconCatalog.select.graphic, drawing, 'Escape restores the appearance snapshot');
  void editor.overlay;
  assert.equal(descendants(surface).find((child) => child.id === 'icon-editor-undo').disabled, true);

  input.focus();
  input.value = '5.25';
  input.dispatchEvent(new Event('input'));
  input.value = '7.5';
  input.dispatchEvent(new Event('input'));
  inputKey(input, 'Enter');
  const edited = iconCatalog.select.graphic;
  assert.equal(edited.shapes[0].stroke.width, 7.5);
  assert.equal(edited.shapes[0].path, drawing.shapes[0].path);
  action('undo');
  assert.equal(iconCatalog.select.graphic, drawing);
  void editor.overlay;
  assert.equal(descendants(surface).find((child) => child.id === 'icon-editor-undo').disabled, true);
  action('redo');
  assert.equal(iconCatalog.select.graphic, edited);
});

test('appearance supports mixed selected paths and stays inactive during a pen draft', (t) => {
  const { editor, surface, drawing, screenPoint, click, action } = setup(t);
  const original = { ...drawing, shapes: [drawing.shapes[0], {
    path: [{ type: 'move', to: { x: 3, y: 18 } }, { type: 'line', to: { x: 17, y: 18 } }],
    fill: 'evenodd', stroke: { width: 6, cap: 'square', join: 'bevel' },
  }] };
  updateIconGraphic('select', original);
  click();
  click(screenPoint({ x: 3, y: 18 }), { shiftKey: true });
  const appearance = editor.overlay.layers.find((layer) => layer.rectangles.some((rect) => rect.id === 'icon-path-appearance'));
  assert.deepEqual(appearance.icons.map((icon) => icon.source), [iconCatalog.minus, iconCatalog.check]);
  const fill = appearanceControl(surface, 'icon-path-fill');
  assert.equal(fill.attributes.get('aria-checked'), 'mixed');
  const width = appearanceControl(surface, 'icon-path-stroke-width');
  assert.equal(width.placeholder, 'Mixed');
  fill.dispatchEvent(new Event('click'));
  assert.equal(iconCatalog.select.graphic.shapes[0].fill, 'nonzero');
  assert.equal(iconCatalog.select.graphic.shapes[1].fill, 'evenodd');
  void editor.overlay;
  width.focus();
  width.value = '3.25';
  width.dispatchEvent(new Event('input'));
  inputKey(width, 'Enter');
  const edited = iconCatalog.select.graphic;
  assert.deepEqual(edited.shapes.map((shape) => shape.stroke.width), [3.25, 3.25]);
  assert.equal(edited.shapes[1].stroke.cap, 'square');
  assert.equal(edited.shapes[1].stroke.join, 'bevel');

  action('pen');
  click(screenPoint({ x: 4, y: 16 }));
  void editor.overlay;
  assert.ok(fill.hidden || fill.disabled);
  fill.dispatchEvent(new Event('click'));
  assert.equal(iconCatalog.select.graphic, edited, 'disabled appearance controls cannot mutate a pen draft or its document');
});

test('finishing an appearance edit immediately enables the first canvas toolbar click', (t) => {
  const { editor, surface, drawing, layout, click, key, action, selected } = setup(t);
  click();
  void editor.overlay;
  const input = appearanceControl(surface, 'icon-path-stroke-width');
  input.focus();
  input.value = '4.25';
  input.dispatchEvent(new Event('input'));
  void editor.overlay;
  const penButton = descendants(surface).find((child) => child.id === 'icon-editor-pen');
  assert.equal(penButton.disabled, true, 'the toolbar is busy while the field is editing');
  const pen = layout.toolbar.buttons.find((button) => button.action === 'pen');
  click({ x: pen.x + pen.width / 2, y: pen.y + pen.height / 2 });
  void editor.overlay;
  assert.equal(iconCatalog.select.graphic.shapes[0].stroke.width, 4.25);
  assert.equal(penButton.attributes.get('aria-pressed'), 'true', 'the first click both commits the field and activates Pen');
  assert.equal(surface.captures.size, 0);
  key('Escape');
  action('undo');
  assert.equal(iconCatalog.select.graphic, drawing);
  assert.deepEqual(selected(), ['0:0:to']);
});

test('stroke-width scrubbing isolates editor shortcuts and commits the final release outside the panel', (t) => {
  const { editor, surface, drawing, click, pointer, key, action, selected } = setup(t);
  click();
  const rectangles = (overlay) => [...overlay.rectangles, ...(overlay.layers ?? []).flatMap(rectangles)];
  const field = rectangles(editor.overlay).find((rectangle) => rectangle.id === 'icon-path-stroke-width');
  assert.ok(field);
  const start = { x: field.x + 8, y: field.y + field.height / 2 };
  pointer('pointerdown', start, { buttons: 1 });
  assert.equal(surface.captures.size, 1);
  for (const shortcut of ['ArrowRight', 'Delete', 'p']) key(shortcut);
  assert.equal(iconCatalog.select.graphic, drawing, 'scrubbing must not move or delete anchors');
  assert.deepEqual(selected(), ['0:0:to']);
  assert.equal(descendants(surface).find((child) => child.id === 'icon-editor-select').attributes.get('aria-pressed'), 'true');
  assert.equal(surface.captures.size, 1, 'editor shortcuts must not end the field gesture');
  pointer('pointermove', { x: start.x + 10, y: start.y }, { buttons: 1 });
  assert.equal(iconCatalog.select.graphic.shapes[0].stroke.width, 12);
  pointer('pointerup', { x: start.x + 35, y: start.y + 150 }, { buttons: 0 });
  const edited = iconCatalog.select.graphic;
  assert.equal(edited.shapes[0].stroke.width, 37, 'the final release position is applied beyond the panel');
  assert.equal(edited.shapes[0].path, drawing.shapes[0].path);
  assert.equal(surface.captures.size, 0);
  action('undo');
  assert.equal(iconCatalog.select.graphic, drawing);
  void editor.overlay;
  assert.equal(descendants(surface).find((child) => child.id === 'icon-editor-undo').disabled, true);
  action('redo');
  assert.equal(iconCatalog.select.graphic, edited);
});
