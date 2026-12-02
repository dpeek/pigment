import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

register(new URL('./raster-test-loader.mjs', import.meta.url));
const { createScreenNavigation } = await import('../src/screen-navigation.ts');
const { layoutScreenNavigation, SCREENS } = await import('../src/app-layout.ts');
const { snapshotMetrics, restoreMetrics, updateMetric } = await import('../src/ui/metrics.ts');

class ElementStub extends EventTarget {
  constructor(tagName = 'nav') {
    super(); this.tagName = tagName; this.children = []; this.style = {}; this.attributes = new Map();
    this.clientHeight = 720;
  }
  append(...children) { for (const child of children) { child.parent = this; this.children.push(child); } }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  matches() { return false; }
  focus() {
    if (document.activeElement !== this) document.activeElement?.dispatchEvent(new Event('blur'));
    document.activeElement = this; this.dispatchEvent(new Event('focus'));
  }
}

function setup(t) {
  const previous = new Map(['document', 'window'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  globalThis.document = { createElement: (tag) => new ElementStub(tag), activeElement: undefined };
  globalThis.window = new EventTarget();
  const metrics = snapshotMetrics();
  const surface = new ElementStub();
  const changes = [];
  const navigation = createScreenNavigation(surface, (screen) => {
    changes.push(screen); navigation.setScreen(screen);
  });
  navigation.setScreen('components');
  const all = (element) => [element, ...element.children.flatMap(all)];
  const button = (id) => all(surface).find((element) => element.id === id);
  const key = (id, value) => {
    const event = Object.assign(new Event('keydown', { cancelable: true }), {
      key: value, altKey: false, metaKey: false, ctrlKey: false,
    });
    button(id).dispatchEvent(event); return event;
  };
  t.after(() => {
    navigation.destroy(); restoreMetrics(metrics);
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
    }
  });
  return { navigation, surface, changes, button, key };
}

test('navigation exposes only the three screens while inspectors remain persistent', (t) => {
  const { surface, changes, button } = setup(t);
  const tabs = surface.children.find((element) => element.getAttribute('role') === 'tablist');
  assert.deepEqual(tabs.children.map((element) => element.id), SCREENS.map((screen) => `screen-${screen}`));
  assert.equal(button('theme-toggle'), undefined);
  assert.equal(surface.children.length, 1);
  assert.equal(button('screen-components').getAttribute('aria-selected'), 'true');
  button('screen-editor').dispatchEvent(new Event('click'));
  assert.equal(button('screen-components').getAttribute('aria-selected'), 'false');
  assert.equal(button('screen-editor').getAttribute('aria-selected'), 'true');
  assert.deepEqual(changes, ['editor']);
});

test('navigation keys are consumed and move focus between screens', (t) => {
  const { button, key, changes } = setup(t);
  for (const [pressed, target] of [['ArrowUp', 'icons'], ['ArrowDown', 'editor'], ['Home', 'editor'], ['End', 'components']]) {
    button('screen-components').focus();
    assert.equal(key('screen-components', pressed).defaultPrevented, true);
    assert.equal(document.activeElement, button(`screen-${target}`));
    assert.equal(button(`screen-${target}`).getAttribute('aria-selected'), 'true');
  }
  const count = changes.length;
  assert.equal(key('screen-components', 'ArrowLeft').defaultPrevented, true);
  assert.equal(key('screen-components', 'ArrowRight').defaultPrevented, true);
  assert.equal(changes.length, count);
});

test('live metric edits update dock native hit areas and GPU bounds together', (t) => {
  const { navigation, surface, button } = setup(t);
  const before = button('screen-components').style.cssText;
  updateMetric('controlHeight', 40); updateMetric('toolbarGap', 10); updateMetric('iconSize', 24);
  const overlay = navigation.overlay;
  const layout = layoutScreenNavigation(surface.clientHeight);
  assert.notEqual(button('screen-components').style.cssText, before);
  for (const bounds of layout.buttons) {
    const id = `screen-${bounds.action}`;
    assert.equal(button(id).style.cssText, `left:${bounds.x}px;top:${bounds.y}px;width:${bounds.width}px;height:${bounds.height}px`);
    const drawing = overlay.rectangles.find((rect) => rect.id === `app-tab-${bounds.action}`);
    assert.deepEqual({ x: drawing.x, y: drawing.y, width: drawing.width, height: drawing.height },
      { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
  }
  assert.ok(overlay.icons.every((icon) => icon.width === 24 && icon.height === 24));
});
