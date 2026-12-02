import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { setMaxListeners } from 'node:events';

register(new URL('./raster-test-loader.mjs', import.meta.url));
const { createSelect } = await import('../src/ui/select.ts');
const { iconCatalog } = await import('../src/icons/index.ts');

class ElementStub extends EventTarget {
  constructor(tagName = 'div') {
    super(); this.tagName = tagName; this.style = {}; this.children = []; this.attributes = new Map();
    this.captures = new Set(); this.clientWidth = 1000; this.clientHeight = 800;
  }
  append(...children) { for (const child of children) { child.parent = this; this.children.push(child); } }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  contains(element) { return element === this || this.children.some((child) => child.contains(element)); }
  focus() {
    if (document.activeElement === this) return;
    document.activeElement?.blur(); document.activeElement = this; this.dispatchEvent(new Event('focus'));
  }
  blur() {
    if (document.activeElement === this) { document.activeElement = undefined; this.dispatchEvent(new Event('blur')); }
  }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
  setPointerCapture(id) { this.captures.add(id); }
  hasPointerCapture(id) { return this.captures.has(id); }
  releasePointerCapture(id) { if (this.captures.delete(id)) this.onRelease?.(id); }
}

const options = [
  { value: 'fruit-1', label: 'Apple' }, { value: 'fruit-2', label: 'Apricot', icon: 'check' },
  { value: 'fruit-3', label: 'Banana' }, { value: 'fruit-4', label: 'Blueberry' }, { value: 'fruit-5', label: 'Cherry' },
];
const anchor = { x: 764, y: 100, width: 220, height: 32 };
const descendants = (element) => element.children.flatMap((child) => [child, ...descendants(child)]);
const center = (rect) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });

function setup(t, items = options, initial = items[0]?.value) {
  setMaxListeners(1000);
  const globals = { Element: ElementStub, window: new EventTarget(), document: {
    body: new ElementStub('body'), createElement: (tag) => new ElementStub(tag),
  }, OffscreenCanvas: class { getContext() { return { measureText: (text) => ({ width: text.length * 6 }) }; } } };
  const old = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  Object.assign(globalThis, globals);
  const surface = new ElementStub('svg'), changes = [], opens = [];
  const select = createSelect(surface, { id: 'fruit', label: 'Fruit', options: items,
    placeholder: 'Choose a fruit', onChange: (value) => changes.push(value), onOpen: () => opens.push(true) });
  select.update(initial, anchor, false, 'first');
  const element = (id) => descendants(document.body).find((candidate) => candidate.id === id);
  const key = (key, extra = {}) => {
    const event = Object.assign(new Event('keydown', { cancelable: true }), {
      key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, ...extra,
    });
    window.dispatchEvent(event); return event;
  };
  const pointer = (type, point, extra = {}) => select.handlePointer(Object.assign(new Event(type, { cancelable: true }), {
    clientX: point.x, clientY: point.y, pointerId: 1, isPrimary: true, button: 0,
    buttons: type === 'pointerup' ? 0 : 1, ...extra,
  }));
  const wheel = (point, extra = {}) => {
    const event = Object.assign(new Event('wheel', { cancelable: true }), {
      clientX: point.x, clientY: point.y, deltaY: 64, deltaMode: 0, ctrlKey: false, metaKey: false, ...extra,
    });
    return { handled: select.handleWheel(event), event };
  };
  const rows = () => select.popupLayers.filter((layer) => layer.rectangles[0]?.id.startsWith('fruit-row-'));
  const rowPoint = (index) => {
    const layer = rows().find((candidate) => candidate.rectangles[0].id === `fruit-row-${index}`);
    assert.ok(layer, `visible row ${index}`);
    const rect = layer.rectangles[0], clip = layer.clip;
    return { x: rect.x + rect.width / 2,
      y: (Math.max(rect.y, clip.y) + Math.min(rect.y + rect.height, clip.y + clip.height)) / 2 };
  };
  const active = () => select.trigger.attributes.get('aria-activedescendant');
  const open = () => { select.trigger.focus(); key('Enter'); assert.equal(select.isOpen, true); };
  t.after(() => {
    select.destroy();
    for (const [key, descriptor] of old) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  });
  return { select, surface, changes, opens, element, key, pointer, wheel, rows, rowPoint, active, open };
}

test('selects support plain text values, optional icons and accessible selected state', (t) => {
  const { select, element, open, key, changes } = setup(t);
  assert.equal(select.trigger.tagName, 'button');
  assert.equal(select.trigger.attributes.get('role'), 'combobox');
  assert.equal(select.trigger.attributes.get('aria-controls'), 'fruit-listbox');
  assert.equal(select.trigger.textContent, 'Apple');
  assert.equal(select.layers[0].icons.length, 1, 'plain text fields draw only the chevron');
  assert.equal(element('fruit-option-0').attributes.get('aria-selected'), 'true');
  open();
  assert.equal(element('fruit-listbox').hidden, false);
  assert.equal(select.popupLayers[0].rectangles[0].shadow, 'panel');
  assert.equal(select.popupLayers[0].clip, undefined, 'popup shadow is not clipped');
  key('ArrowDown'); key('Enter');
  assert.deepEqual(changes, ['fruit-2']);
  assert.equal(select.trigger.value, 'fruit-2');
  assert.equal(select.layers[0].icons[0].source, iconCatalog.check);
  assert.equal(element('fruit-option-0').attributes.get('aria-selected'), 'false');
  assert.equal(element('fruit-option-1').attributes.get('aria-selected'), 'true');
  assert.equal(element('fruit-listbox').hidden, true);
  assert.equal(select.trigger.attributes.get('aria-activedescendant'), undefined);
});

test('keyboard navigation highlights without editing, Escape cancels and explicit acceptance commits once', (t) => {
  const { select, changes, key, active, open } = setup(t);
  open(); key('End');
  assert.equal(active(), 'fruit-option-4');
  assert.equal(select.trigger.value, 'fruit-1');
  assert.deepEqual(changes, []);
  assert.equal(key('Escape').defaultPrevented, true);
  assert.equal(select.isOpen, false);
  assert.equal(select.trigger.value, 'fruit-1');
  assert.equal(document.activeElement, select.trigger);
  open(); key('ArrowDown'); key('ArrowDown'); key('ArrowUp'); key(' ');
  assert.deepEqual(changes, ['fruit-2']);
  open(); key('Enter');
  assert.deepEqual(changes, ['fruit-2'], 'reaccepting the selected option creates no change');
});

test('Tab, focus loss and document shortcuts dismiss without consuming focus navigation or edits', (t) => {
  const { select, changes, open, key } = setup(t);
  open(); key('ArrowDown');
  assert.equal(key('Tab').defaultPrevented, false);
  assert.equal(select.isOpen, false);
  const next = new ElementStub('button'); next.focus();
  assert.equal(document.activeElement, next);
  open(); next.focus();
  assert.equal(select.isOpen, false);
  open(); key('End');
  assert.equal(key('z', { metaKey: true }).defaultPrevented, false);
  assert.equal(select.isOpen, false);
  assert.deepEqual(changes, []);
});

test('typeahead searches labels, cycles repeated letters and ignores composition', (t) => {
  const { select, open, key, active, changes } = setup(t);
  open(); key('b');
  assert.equal(active(), 'fruit-option-2');
  key('b'); assert.equal(active(), 'fruit-option-3');
  key('b'); assert.equal(active(), 'fruit-option-2');
  key('Escape'); open(); key('a'); key('p'); key('r');
  assert.equal(active(), 'fruit-option-1');
  assert.equal(key('c', { isComposing: true }).defaultPrevented, false);
  assert.equal(active(), 'fruit-option-1');
  key('Enter');
  assert.deepEqual(changes, ['fruit-2']);
  assert.equal(select.trigger.textContent, 'Apricot');
});

test('keyboard navigation reveals distant choices and wheel scrolling stays inside the popup', (t) => {
  const items = Array.from({ length: 40 }, (_, i) => ({ value: `value-${i}`, label: `Choice ${i}` }));
  const { select, open, key, active, rows, rowPoint, wheel } = setup(t, items, 'value-35');
  open();
  assert.equal(active(), 'fruit-option-35');
  rowPoint(35);
  key('End'); rowPoint(39);
  key('Home');
  assert.equal(rows()[0].rectangles[0].id, 'fruit-row-0');
  const point = rowPoint(0);
  const scrolled = wheel(point, { deltaY: 2, deltaMode: 1 });
  assert.equal(scrolled.handled, true);
  assert.equal(scrolled.event.defaultPrevented, true);
  assert.equal(rows()[0].rectangles[0].id, 'fruit-row-2');
  wheel(point, { ctrlKey: true, deltaY: 500 });
  assert.equal(rows()[0].rectangles[0].id, 'fruit-row-2');
  assert.equal(wheel({ x: 10, y: 10 }).handled, false);
  key('Home'); key('PageDown');
  assert.equal(active(), 'fruit-option-8'); rowPoint(8);
  key('PageUp');
  assert.equal(active(), 'fruit-option-0'); rowPoint(0);
  assert.equal(select.trigger.value, 'value-35');
});

test('scrollbar track clicks and captured thumb drags scroll without selecting options', (t) => {
  const items = Array.from({ length: 40 }, (_, i) => ({ value: `value-${i}`, label: `Choice ${i}` }));
  const { select, surface, open, pointer, rows, changes } = setup(t, items);
  const thumb = () => select.popupLayers.flatMap((layer) => layer.rectangles).find((rect) => rect.id === 'fruit-scrollbar');
  open();
  const clip = rows()[0].clip;
  const trackBottom = { x: thumb().x + thumb().width / 2, y: clip.y + clip.height - 1 };
  pointer('pointerdown', trackBottom);
  assert.equal(surface.captures.size, 1);
  assert.equal(rows().at(-1).rectangles[0].id, 'fruit-row-39');
  pointer('pointerup', trackBottom);
  assert.equal(surface.captures.size, 0);
  assert.equal(select.isOpen, true);
  pointer('pointerdown', center(thumb()));
  const aboveTrack = { x: trackBottom.x, y: clip.y - 100 };
  pointer('pointermove', aboveTrack);
  assert.equal(rows()[0].rectangles[0].id, 'fruit-row-0', 'dragging beyond the track clamps to the first option');
  pointer('pointerup', aboveTrack);
  assert.equal(surface.captures.size, 0);
  assert.equal(select.pointerId, undefined);
  assert.equal(select.isOpen, true);
  assert.equal(select.trigger.value, 'value-0');
  assert.deepEqual(changes, []);
});

test('pointer selection requires a matching release and survives synchronous capture loss', (t) => {
  const { select, surface, pointer, rowPoint, changes } = setup(t);
  surface.onRelease = (pointerId) => pointer('lostpointercapture', { x: 0, y: 0 }, { pointerId });
  pointer('pointerdown', center(anchor)); pointer('pointerup', center(anchor));
  assert.equal(select.isOpen, true);
  const second = rowPoint(1), third = rowPoint(2);
  pointer('pointerdown', second);
  pointer('pointerup', second, { pointerId: 2 });
  assert.equal(select.pointerId, 1);
  assert.deepEqual(changes, []);
  pointer('pointerup', third);
  assert.deepEqual(changes, []);
  assert.equal(surface.captures.size, 0);
  pointer('pointerdown', second); pointer('pointercancel', second); pointer('pointerup', second);
  assert.deepEqual(changes, []);
  assert.equal(surface.captures.size, 0);
  pointer('pointerdown', second); pointer('pointerup', second);
  assert.deepEqual(changes, ['fruit-2']);
  assert.equal(select.isOpen, false);
  assert.equal(surface.captures.size, 0);
  assert.equal(document.activeElement, select.trigger);
});

test('outside presses and window blur dismiss without committing or swallowing the outside event', (t) => {
  const { select, open, key, changes } = setup(t);
  open(); key('ArrowDown');
  const outside = Object.assign(new Event('pointerdown', { cancelable: true }), { clientX: 10, clientY: 10 });
  window.dispatchEvent(outside);
  assert.equal(select.isOpen, false);
  assert.equal(outside.defaultPrevented, false);
  open(); key('End'); window.dispatchEvent(new Event('blur'));
  assert.equal(select.isOpen, false);
  assert.deepEqual(changes, []);
});

test('disabling, hiding, changing value or changing owner cancels pending selection and capture', (t) => {
  const { select, open, pointer, rowPoint, surface, changes } = setup(t);
  open(); pointer('pointerdown', rowPoint(2));
  select.update('fruit-1', anchor, false, 'second');
  assert.equal(select.isOpen, false);
  assert.equal(surface.captures.size, 0);
  open(); select.update('fruit-4', anchor, false, 'second');
  assert.equal(select.isOpen, false);
  assert.equal(select.trigger.textContent, 'Blueberry');
  open(); select.update('fruit-4', anchor, true, 'second');
  assert.equal(select.isOpen, false);
  assert.equal(select.trigger.disabled, true);
  select.trigger.dispatchEvent(new Event('click'));
  assert.equal(select.isOpen, false);
  select.update('fruit-4', undefined, false, 'second');
  assert.equal(select.trigger.hidden, true);
  assert.deepEqual(select.layers, []);
  assert.equal(select.hit(center(anchor)), false);
  assert.deepEqual(changes, []);
});

test('empty selects expose a placeholder and cannot open', (t) => {
  const { select, key, pointer, changes, opens } = setup(t, []);
  assert.equal(select.trigger.textContent, 'Choose a fruit');
  assert.equal(select.trigger.disabled, true);
  select.trigger.focus(); key('Enter');
  select.trigger.dispatchEvent(new Event('click'));
  pointer('pointerdown', center(anchor)); pointer('pointerup', center(anchor));
  assert.equal(select.isOpen, false);
  assert.deepEqual(select.popupLayers, []);
  assert.deepEqual(changes, []);
  assert.deepEqual(opens, []);
});
